package agent

import (
	"encoding/json"
	"fmt"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/taskpps/execution-agent/logger"
)

type WsClient struct {
	url            string
	agentID        string
	secret         string
	hostname       string
	agentPID       int
	osName         string
	archName       string
	conn           *websocket.Conn
	mu             sync.Mutex
	connected      bool
	done           chan struct{}
	OnCommand      func(ExecCommand)
	OnCancel       func(string)
	OnComplete     func(CompleteRequest)
	reconnect      bool
	pendingResults []ExecResult
	closeOnce      sync.Once
}

func NewWsClient(url, agentID, secret, hostname string, agentPID int, osName, archName string) *WsClient {
	return &WsClient{
		url:       url,
		agentID:   agentID,
		secret:    secret,
		hostname:  hostname,
		agentPID:  agentPID,
		osName:    osName,
		archName:  archName,
		done:      make(chan struct{}),
		reconnect: true,
	}
}

func (c *WsClient) Connect() error {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.connected {
		return nil
	}

	dialer := websocket.Dialer{
		HandshakeTimeout: 10 * time.Second,
	}
	conn, _, err := dialer.Dial(c.url, nil)
	if err != nil {
		return fmt.Errorf("websocket dial %s: %w", c.url, err)
	}

	c.conn = conn
	c.connected = true

	if err := c.sendHandshake(); err != nil {
		conn.Close()
		c.connected = false
		return err
	}

	logger.Info("WebSocket connected to %s", c.url)
	return nil
}

func (c *WsClient) sendHandshake() error {
	msg := Message{
		Type: MsgTypeHandshakeRequest,
		Data: HandshakeRequest{
			AgentID:  c.agentID,
			Secret:   c.secret,
			Version:  ProtocolVersion,
			Hostname: c.hostname,
			AgentPID: c.agentPID,
			OS:       c.osName,
			Arch:     c.archName,
		},
	}
	return c.writeJSON(msg)
}

func (c *WsClient) readHandshakeResponse() (*HandshakeResponse, error) {
	var msg Message
	if err := c.conn.ReadJSON(&msg); err != nil {
		return nil, fmt.Errorf("read handshake response: %w", err)
	}
	if msg.Type != MsgTypeHandshakeResponse {
		return nil, fmt.Errorf("unexpected message type: %s", msg.Type)
	}
	data, _ := json.Marshal(msg.Data)
	var resp HandshakeResponse
	if err := json.Unmarshal(data, &resp); err != nil {
		return nil, fmt.Errorf("decode handshake response: %w", err)
	}
	return &resp, nil
}

func (c *WsClient) Run() {
	go c.readLoop()
}

// v2 (2026-12): 移除主动发送 heartbeat_response 的 heartbeatLoop。
// 旧实现与协议方向相反（心跳请求由 Server→Agent 发起），且会让 Server 的
// “无消息才发请求”逻辑永远不触发，导致空闲连接 90s 读超时反复重连。
// 现在由 Server 周期性下发 heartbeat_request，Agent 在 handleMessage 中回复。

func (c *WsClient) readLoop() {
	for {
		select {
		case <-c.done:
			return
		default:
		}

		c.mu.Lock()
		conn := c.conn
		c.mu.Unlock()

		if conn == nil {
			c.mu.Lock()
			reconnect := c.reconnect
			c.mu.Unlock()
			if reconnect {
				c.tryReconnect()
				c.mu.Lock()
				isConnected := c.connected
				c.mu.Unlock()
				if isConnected {
					c.flushPendingResults()
				}
				continue
			}
			return
		}

		var msg Message
		// 设置读超时，快速检测连接断开（2 倍心跳间隔 + 缓冲）
		conn.SetReadDeadline(time.Now().Add(90 * time.Second))
		if err := conn.ReadJSON(&msg); err != nil {
			logger.Warn("WebSocket read error: %v", err)
			c.handleDisconnect()
			c.mu.Lock()
			reconnect := c.reconnect
			c.mu.Unlock()
			if reconnect {
				c.tryReconnect()
				// v2 (2026-12): 读错误触发的重连路径此前漏掉 flushPendingResults，
				// 断线期间发送失败的 exec_result 会一直滞留在 pendingResults，
				// 服务端等待命令结果只能等到超时。重连成功后立即补发。
				if c.IsConnected() {
					c.flushPendingResults()
				}
				continue
			}
			return
		}

		c.handleMessage(msg)
	}
}

func (c *WsClient) handleMessage(msg Message) {
	switch msg.Type {
	case MsgTypeExecCommand:
		data, _ := json.Marshal(msg.Data)
		var cmd ExecCommand
		if err := json.Unmarshal(data, &cmd); err != nil {
			logger.Error("Failed to decode exec_command: %v", err)
			return
		}
		logger.Info("Received exec_command: %s", cmd.CommandID)
		if c.OnCommand != nil {
			c.OnCommand(cmd)
		}

	case MsgTypeCancelCommand:
		data, _ := json.Marshal(msg.Data)
		var cancel CancelCommand
		if err := json.Unmarshal(data, &cancel); err != nil {
			logger.Error("Failed to decode cancel_command: %v", err)
			return
		}
		logger.Info("Received cancel_command: %s", cancel.CommandID)
		if c.OnCancel != nil {
			c.OnCancel(cancel.CommandID)
		}

	case MsgTypeCompleteRequest:
		data, _ := json.Marshal(msg.Data)
		var req CompleteRequest
		if err := json.Unmarshal(data, &req); err != nil {
			logger.Error("Failed to decode complete_request: %v", err)
			return
		}
		logger.Debug("Received complete_request: %s", req.RequestID)
		if c.OnComplete != nil {
			c.OnComplete(req)
		}

	case MsgTypeHeartbeatRequest:
		c.SendHeartbeatResponse()

	case MsgTypePing:
		c.SendHeartbeatResponse()
	}
}

func (c *WsClient) SendStdout(commandID, data string) error {
	return c.sendMsg(MsgTypeStdoutChunk, StdoutChunk{CommandID: commandID, Data: data})
}

func (c *WsClient) SendStderr(commandID, data string) error {
	return c.sendMsg(MsgTypeStderrChunk, StderrChunk{CommandID: commandID, Data: data})
}

func (c *WsClient) SendResult(result ExecResult) error {
	err := c.sendMsg(MsgTypeExecResult, result)
	if err != nil {
		c.mu.Lock()
		c.pendingResults = append(c.pendingResults, result)
		c.mu.Unlock()
		return err
	}
	return nil
}

// SendComplete 发送补全结果。补全是瞬时交互，不做断线重发（pendingResults 机制
// 只服务 exec_result），断线时结果直接丢弃，服务端超时即可。
func (c *WsClient) SendComplete(result CompleteResult) error {
	return c.sendMsg(MsgTypeCompleteResult, result)
}

func (c *WsClient) SendHeartbeatResponse() error {
	return c.sendMsg(MsgTypeHeartbeatResponse, map[string]string{})
}

func (c *WsClient) sendMsg(msgType MessageType, data interface{}) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	if !c.connected || c.conn == nil {
		return fmt.Errorf("not connected")
	}

	msg := Message{Type: msgType, Data: data}
	if err := c.conn.WriteJSON(msg); err != nil {
		c.connected = false
		return err
	}
	return nil
}

func (c *WsClient) handleDisconnect() {
	c.mu.Lock()
	if c.conn != nil {
		c.conn.Close()
		c.conn = nil
	}
	c.connected = false
	c.mu.Unlock()
	logger.Warn("WebSocket disconnected")
}

func (c *WsClient) tryReconnect() {
	backoffs := []time.Duration{1, 2, 4, 8, 16, 30, 60}
	for i := 0; ; i++ {
		select {
		case <-c.done:
			return
		default:
		}
		idx := i
		if idx >= len(backoffs) {
			idx = len(backoffs) - 1
		}
		d := backoffs[idx]
		logger.Info("Reconnecting in %v...", d)
		time.Sleep(d * time.Second)
		err := c.Connect()
		if err == nil {
			logger.Info("Reconnected successfully")
			return
		}
		logger.Warn("Reconnect failed: %v", err)
		// 已耗尽初始回退序列后，每次等待 60s 再试
		if i >= len(backoffs)-1 {
			i = len(backoffs) - 2 // 下次循环使用 60s
		}
	}
}

func (c *WsClient) Close() {
	c.mu.Lock()
	c.reconnect = false
	c.mu.Unlock()
	c.closeOnce.Do(func() { close(c.done) })
	c.handleDisconnect()
}

func (c *WsClient) flushPendingResults() {
	c.mu.Lock()
	results := c.pendingResults
	c.pendingResults = nil
	c.mu.Unlock()

	for _, result := range results {
		if err := c.sendMsg(MsgTypeExecResult, result); err != nil {
			logger.Error("Failed to flush pending result %s: %v", result.CommandID, err)
			c.mu.Lock()
			c.pendingResults = append(c.pendingResults, result)
			c.mu.Unlock()
			return
		}
		logger.Info("Flushed pending result for command %s (exit_code=%d)", result.CommandID, result.ExitCode)
	}
}

func (c *WsClient) writeJSON(v interface{}) error {
	if c.conn == nil {
		return fmt.Errorf("not connected")
	}
	return c.conn.WriteJSON(v)
}

func (c *WsClient) IsConnected() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.connected
}

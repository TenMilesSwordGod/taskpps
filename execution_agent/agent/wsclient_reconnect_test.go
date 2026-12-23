package agent

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// TestWsClient_ReconnectFlushesPendingResults 验证 v2 (2026-12) 修复：
// 断线期间 SendResult 失败的 exec_result 必须在自动重连后补发，
// 否则服务端会一直等不到命令结果直到超时。
func TestWsClient_ReconnectFlushesPendingResults(t *testing.T) {
	upgrader := websocket.Upgrader{}
	var connCount int32
	received := make(chan ExecResult, 1)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()

		// 读取握手请求并回复
		var hs Message
		if err := conn.ReadJSON(&hs); err != nil {
			return
		}
		if hs.Type != MsgTypeHandshakeRequest {
			return
		}
		if err := conn.WriteJSON(Message{
			Type: MsgTypeHandshakeResponse,
			Data: map[string]interface{}{"agent_id": "agent-1"},
		}); err != nil {
			return
		}

		n := atomic.AddInt32(&connCount, 1)
		if n == 1 {
			// 第一次连接在握手后立刻断开，触发客户端 read error 重连
			return
		}

		// 第二次连接应收到补发的 exec_result
		for {
			var msg Message
			if err := conn.ReadJSON(&msg); err != nil {
				return
			}
			if msg.Type == MsgTypeHeartbeatResponse {
				continue
			}
			if msg.Type != MsgTypeExecResult {
				continue
			}
			raw, _ := json.Marshal(msg.Data)
			var res ExecResult
			if err := json.Unmarshal(raw, &res); err != nil {
				return
			}
			select {
			case received <- res:
			default:
			}
			return
		}
	}))
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http")
	c := NewWsClient(wsURL, "agent-1", "secret", "host", 1, "linux", "amd64")
	if err := c.Connect(); err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer c.Close()

	// 模拟断线期间失败的结果（真实路径由 SendResult 写入 pendingResults）
	c.mu.Lock()
	c.pendingResults = []ExecResult{{CommandID: "cmd-reconnect", ExitCode: 0}}
	c.mu.Unlock()

	c.Run()

	select {
	case res := <-received:
		if res.CommandID != "cmd-reconnect" {
			t.Fatalf("expected cmd-reconnect, got %s", res.CommandID)
		}
	case <-time.After(8 * time.Second):
		t.Fatal("reconnected client did not flush pending exec_result")
	}
}

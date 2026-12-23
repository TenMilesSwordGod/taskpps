package agent

import (
	"os"
	"os/signal"
	"runtime"
	"syscall"
	"time"

	"github.com/taskpps/execution-agent/logger"
)

type Agent struct {
	config   *AgentConfig
	wsClient *WsClient
	executor *Executor
	stopCh   chan struct{}
}

type AgentConfig struct {
	ServerURL string
	AgentID   string
	Secret    string
	Shell     string
	WorkDir   string
}

func NewAgent(config *AgentConfig) *Agent {
	a := &Agent{
		config: config,
		stopCh: make(chan struct{}),
	}

	hostname, _ := os.Hostname()
	a.wsClient = NewWsClient(config.ServerURL, config.AgentID, config.Secret, hostname, os.Getpid(), runtime.GOOS, runtime.GOARCH)
	a.executor = NewExecutor(
		config.Shell,
		config.WorkDir,
		a.onStdout,
		a.onStderr,
		a.onResult,
	)

	a.wsClient.OnCommand = func(cmd ExecCommand) {
		a.executor.Execute(cmd)
	}
	a.wsClient.OnCancel = func(commandID string) {
		// v2 (2026-12): Cancel 内含 SIGTERM→最多 5s→SIGKILL 的等待，不能放在
		// WebSocket readLoop 里同步执行，否则会阻塞后续 exec/cancel/heartbeat。
		go a.executor.Cancel(commandID)
	}
	// 补全异步执行：compgen 是独立子进程，不阻塞 readLoop 心跳/命令分发
	a.wsClient.OnComplete = func(req CompleteRequest) {
		go func() {
			result := a.executor.Complete(req)
			if err := a.wsClient.SendComplete(result); err != nil {
				logger.Warn("SendComplete error: %v", err)
			}
		}()
	}

	return a
}

func (a *Agent) Start() error {
	backoffs := []time.Duration{1, 2, 4, 8, 16}
	var lastErr error
	for i, d := range backoffs {
		if i > 0 {
			// v2 (2026-12): 这里之前打印原始 Duration(2ns) 而不是 2s
			logger.Info("Retrying WebSocket connection in %v (attempt %d/%d)...", d*time.Second, i+1, len(backoffs))
			time.Sleep(d * time.Second)
		}
		if err := a.wsClient.Connect(); err != nil {
			lastErr = err
			logger.Warn("WebSocket connect attempt %d/%d failed: %v", i+1, len(backoffs), err)
			continue
		}
		a.wsClient.Run()

		hostname, _ := os.Hostname()
		logger.Info("Agent started: id=%s host=%s pid=%d", a.config.AgentID, hostname, os.Getpid())

		a.handleSignals()
		return nil
	}
	return lastErr
}

func (a *Agent) Stop() {
	logger.Info("Agent stopping...")
	a.executor.CancelAll()
	a.wsClient.Close()
	close(a.stopCh)
	logger.Info("Agent stopped")
}

func (a *Agent) Wait() {
	<-a.stopCh
}

func (a *Agent) onStdout(commandID, data string) {
	if err := a.wsClient.SendStdout(commandID, data); err != nil {
		logger.Debug("SendStdout error: %v", err)
	}
}

func (a *Agent) onStderr(commandID, data string) {
	if err := a.wsClient.SendStderr(commandID, data); err != nil {
		logger.Debug("SendStderr error: %v", err)
	}
}

func (a *Agent) onResult(result ExecResult) {
	logger.Info("Command %s finished: exit_code=%d signal=%s duration=%dms",
		result.CommandID, result.ExitCode, result.SignalName, result.DurationMs)
	if err := a.wsClient.SendResult(result); err != nil {
		logger.Error("SendResult error: %v", err)
	}
}

func (a *Agent) handleSignals() {
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	go func() {
		select {
		case sig := <-sigCh:
			logger.Info("Received signal %v, shutting down...", sig)
			a.Stop()
		case <-a.stopCh:
		}
		signal.Stop(sigCh)
	}()
}

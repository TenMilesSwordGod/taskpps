package agent

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

// TestExecutorResultAfterAllOutput 验证 v2 (2026-12) 修复：
// exec_result 必须在 stdout/stderr 所有输出回调完成之后才发送，
// 否则服务端收到结果后会立刻移除 output callback，尾部日志永久丢失。
func TestExecutorResultAfterAllOutput(t *testing.T) {
	dir := t.TempDir()
	const lineCount = 5000

	var mu sync.Mutex
	receivedLines := 0
	resultAtLines := -1
	done := make(chan ExecResult, 1)

	executor := NewExecutor("/bin/sh", dir,
		func(commandID, data string) {
			mu.Lock()
			receivedLines += strings.Count(data, "\n")
			mu.Unlock()
		},
		func(commandID, data string) {},
		func(result ExecResult) {
			mu.Lock()
			resultAtLines = receivedLines
			mu.Unlock()
			done <- result
		},
	)

	executor.Execute(ExecCommand{
		CommandID: "out-order",
		Command:   fmt.Sprintf("seq 1 %d", lineCount),
		Cwd:       dir,
	})

	select {
	case result := <-done:
		if result.ExitCode != 0 {
			t.Fatalf("expected exit_code=0, got %d", result.ExitCode)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("timeout waiting for result")
	}

	mu.Lock()
	atResult := resultAtLines
	total := receivedLines
	mu.Unlock()
	if atResult != lineCount || total != lineCount {
		t.Fatalf("output lost/reordered: lines at result=%d, total=%d, want %d", atResult, total, lineCount)
	}
}

// TestExecutorTimeoutKillsProcessGroup 验证 v2 (2026-12) 修复：
// Timeout 必须杀死整个进程组，不能留下后台子进程孤儿。
func TestExecutorTimeoutKillsProcessGroup(t *testing.T) {
	dir := t.TempDir()
	pidFile := filepath.Join(dir, "child.pid")
	done := make(chan ExecResult, 1)

	executor := NewExecutor("/bin/sh", dir,
		func(commandID, data string) {},
		func(commandID, data string) {},
		func(result ExecResult) { done <- result },
	)

	executor.Execute(ExecCommand{
		CommandID: "timeout-group",
		Command:   fmt.Sprintf("sleep 30 & echo $! > %s; wait", pidFile),
		Cwd:       dir,
		Timeout:   1,
	})

	select {
	case result := <-done:
		if result.ExitCode >= 0 {
			t.Fatalf("expected signal exit, got %d", result.ExitCode)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("timeout waiting for result")
	}

	raw, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatalf("read child pid: %v", err)
	}
	childPID, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil {
		t.Fatalf("parse child pid %q: %v", string(raw), err)
	}

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		err = syscall.Kill(childPID, 0)
		if err == syscall.ESRCH {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("child process %d still alive after timeout", childPID)
}

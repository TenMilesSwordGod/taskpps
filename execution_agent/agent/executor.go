package agent

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"time"

	"github.com/taskpps/execution-agent/logger"
)

/** Shell 探测的备选列表。优先级：bash > dash > sh。 */
var shellFallbacks = []string{
	"/bin/bash",
	"/usr/bin/bash",
	"/bin/dash",
	"/usr/bin/dash",
	"/bin/sh",
	"/usr/bin/sh",
}

/**
 * resolveShell 在配置的 shell 不可用时按 fallback 列表自动降级。
 *
 * 直接以 -c 调用未知的 shell 会得到 "fork/exec ...: no such file or directory"
 * (issue #56) 或 "fork/exec ...: permission denied" 这种非常笼统的错误，
 * 用户很难定位是环境缺少 bash 还是路径写错。
 * 降级到存在的 shell 后再启动命令，至少能让流水线继续跑起来。
 */
func resolveShell(configured string) string {
	if configured == "" || isExecutable(configured) {
		return configured
	}
	logger.Warn("Shell %q 不可用，按 fallback 列表自动选择", configured)
	for _, candidate := range shellFallbacks {
		if candidate == configured {
			continue
		}
		if isExecutable(candidate) {
			logger.Warn("使用 fallback shell: %s", candidate)
			return candidate
		}
	}
	logger.Warn("所有 fallback shell 都不存在，将保留原配置 %q 让其失败以便定位", configured)
	return configured
}

// isExecutable 检查路径是否可实际执行。
// 除了 LookPath 解析外，还尝试实际运行来验证动态链接器等依赖可用（issue #171）。
func isExecutable(path string) bool {
	if path == "" {
		return false
	}
	resolved, err := exec.LookPath(path)
	if err != nil {
		return false
	}
	if resolved == "" {
		return false
	}
	// 尝试实际执行，验证动态链接器等运行时依赖存在
	cmd := exec.Command(path, "-c", "exit 0")
	return cmd.Run() == nil
}

type runningCmd struct {
	Cmd       *exec.Cmd
	CommandID string
	Cancel    context.CancelFunc
	StartTime time.Time
	// Exited is closed by waitForCompletion after Wait() returns.
	// Cancel() selects on this instead of calling Wait() a second time
	// (which would return immediately with "Wait was already called").
	Exited chan struct{}
	// StreamsDone is closed after both stdout/stderr stream goroutines have
	// finished invoking callbacks. waitForCompletion waits for it so that
	// exec_result is never sent before all output chunks (v2 2026-12: 修复
	// 输出被 exec_result 抢先、server 删 callback 后丢行的竞态).
	StreamsDone chan struct{}
}

type Executor struct {
	mu          sync.Mutex
	runningCmds map[string]*runningCmd
	shell       string
	defaultDir  string
	onStdout    func(commandID, data string)
	onStderr    func(commandID, data string)
	onResult    func(result ExecResult)
}

func NewExecutor(shell string, defaultDir string, onStdout, onStderr func(string, string), onResult func(ExecResult)) *Executor {
	if shell == "" {
		shell = "/bin/bash"
	}
	return &Executor{
		runningCmds: make(map[string]*runningCmd),
		shell:       resolveShell(shell),
		defaultDir:  defaultDir,
		onStdout:    onStdout,
		onStderr:    onStderr,
		onResult:    onResult,
	}
}

func (e *Executor) Execute(req ExecCommand) {
	e.mu.Lock()
	if _, exists := e.runningCmds[req.CommandID]; exists {
		e.mu.Unlock()
		logger.Warn("Command %s is already running", req.CommandID)
		return
	}
	e.mu.Unlock()

	var ctx context.Context
	var cancel context.CancelFunc
	if req.Timeout > 0 {
		ctx, cancel = context.WithTimeout(context.Background(), time.Duration(req.Timeout)*time.Second)
	} else {
		ctx, cancel = context.WithCancel(context.Background())
	}

	// v2 (2026-09): 命令级 shell 优先于 agent 启动配置（网页端每个 server 可配置）。
	// 刻意不做 resolveShell 降级：用户显式配置的 shell 若在目标机不存在，
	// 必须报错让用户看到（结果里带 fork/exec 错误），而不是悄悄换 bash/dash/sh
	// 执行——那会让"配置了 zsh"的语义静默失效，只有 agent 日志能发现。
	shell := e.shell
	if req.Shell != "" {
		shell = req.Shell
	}
	// Go 1.19 没有 exec.Cmd.Cancel/WaitDelay，改用自建 context watcher 实现超时
	// 时整组 SIGKILL（见下方 goroutine）。
	cmd := exec.Command(shell, "-c", req.Command)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}

	if req.Cwd != "" {
		cmd.Dir = req.Cwd
	} else if e.defaultDir != "" {
		cmd.Dir = e.defaultDir
	}
	if req.Env != nil {
		cmd.Env = mergeEnv(osEnviron(), req.Env)
	}

	// v2 (2026-12): 不再使用 StdoutPipe——cmd.Wait 会在进程退出后关闭管道，
	// 与尚未排空的读 goroutine 竞争导致尾部输出丢失。使用自建 os.Pipe，
	// 由 stream 完成后再发送 exec_result。
	stdoutR, stdoutW, err := os.Pipe()
	if err != nil {
		cancel()
		e.sendResult(ExecResult{CommandID: req.CommandID, ExitCode: -1, Error: fmt.Sprintf("stdout pipe: %v", err)})
		return
	}
	stderrR, stderrW, err := os.Pipe()
	if err != nil {
		_ = stdoutR.Close()
		_ = stdoutW.Close()
		cancel()
		e.sendResult(ExecResult{CommandID: req.CommandID, ExitCode: -1, Error: fmt.Sprintf("stderr pipe: %v", err)})
		return
	}
	cmd.Stdout = stdoutW
	cmd.Stderr = stderrW

	startTime := time.Now()
	if err := cmd.Start(); err != nil {
		_ = stdoutR.Close()
		_ = stdoutW.Close()
		_ = stderrR.Close()
		_ = stderrW.Close()
		cancel()
		e.sendResult(ExecResult{CommandID: req.CommandID, ExitCode: -1, Error: fmt.Sprintf("start: %v", err), DurationMs: time.Since(startTime).Milliseconds()})
		return
	}
	// 父子进程各自持有写端；父进程关闭写端后，子进程全部退出时读端才会 EOF
	_ = stdoutW.Close()
	_ = stderrW.Close()

	rc := &runningCmd{
		Cmd:         cmd,
		CommandID:   req.CommandID,
		Cancel:      cancel,
		StartTime:   startTime,
		Exited:      make(chan struct{}),
		StreamsDone: make(chan struct{}),
	}
	e.mu.Lock()
	e.runningCmds[req.CommandID] = rc
	e.mu.Unlock()

	var streams sync.WaitGroup
	streams.Add(2)
	go func() {
		defer streams.Done()
		defer stdoutR.Close()
		e.streamOutput(req.CommandID, stdoutR, e.onStdout)
	}()
	go func() {
		defer streams.Done()
		defer stderrR.Close()
		e.streamOutput(req.CommandID, stderrR, e.onStderr)
	}()
	go func() {
		streams.Wait()
		close(rc.StreamsDone)
	}()
	// v2 (2026-12): 超时（context deadline）时向整个进程组发 SIGKILL，避免只杀
	// shell 留下 sleep 等孙进程孤儿（旧 exec.CommandContext 默认 Kill 仅杀直接子进程）。
	go func() {
		select {
		case <-ctx.Done():
			select {
			case <-rc.Exited:
				return
			default:
			}
			if err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL); err != nil && !errors.Is(err, syscall.ESRCH) {
				logger.Warn("Failed to kill process group for command %s: %v", req.CommandID, err)
			}
		case <-rc.Exited:
		}
	}()

	go e.waitForCompletion(rc)
}

func (e *Executor) Cancel(commandID string) {
	e.mu.Lock()
	rc, exists := e.runningCmds[commandID]
	e.mu.Unlock()
	if !exists || rc.Cmd == nil || rc.Cmd.Process == nil {
		return
	}

	pid := rc.Cmd.Process.Pid
	logger.Info("Cancelling command %s (PID=%d)", commandID, pid)

	// Send SIGTERM to the entire process group (bash + all children).
	// The command is launched with Setpgid=true so the process is the
	// leader of its own pgid, and a negative PID in kill(2) targets the
	// whole group. This is essential: bash ignores SIGTERM while waiting
	// for its foreground child, so signalling only the parent would leak
	// orphans (e.g. "sleep 15" surviving after bash is killed).
	//
	// Fall back to the per-PID tree walk if Getpgid ever fails.
	pgid, err := syscall.Getpgid(pid)
	if err == nil && pgid == pid {
		_ = syscall.Kill(-pgid, syscall.SIGTERM)
	} else {
		killProcessTree(pid, syscall.SIGTERM)
	}

	// waitForCompletion has already called Wait(); a second Wait() would
	// return immediately ("Wait was already called"), which would make
	// the select fire instantly and skip the SIGKILL fallback. Use the
	// Exited channel that waitForCompletion closes after Wait() returns.
	select {
	case <-rc.Exited:
		logger.Info("Command %s terminated after SIGTERM", commandID)
	case <-time.After(5 * time.Second):
		logger.Warn("Command %s did not respond to SIGTERM, sending SIGKILL", commandID)
		if err == nil && pgid == pid {
			_ = syscall.Kill(-pgid, syscall.SIGKILL)
		} else {
			killProcessTree(pid, syscall.SIGKILL)
		}
		<-rc.Exited
	}

	rc.Cancel()
}

func (e *Executor) CancelAll() {
	e.mu.Lock()
	ids := make([]string, 0, len(e.runningCmds))
	for id := range e.runningCmds {
		ids = append(ids, id)
	}
	e.mu.Unlock()
	for _, id := range ids {
		e.Cancel(id)
	}
}

func (e *Executor) waitForCompletion(rc *runningCmd) {
	err := rc.Cmd.Wait()
	close(rc.Exited)
	duration := time.Since(rc.StartTime).Milliseconds()

	// 等待 stdout/stderr 回调全部完成再回传结果，保证服务端收到 exec_result 时
	// 所有输出都已按序到达（否则 server 会立刻移除 output callback 丢尾部日志）。
	select {
	case <-rc.StreamsDone:
	case <-time.After(5 * time.Second):
		// 后台子进程继承了管道写端时不会 EOF；结果不能无限挂起，超时后继续
		logger.Warn("Command %s streams did not drain within 5s", rc.CommandID)
	}

	result := ExecResult{CommandID: rc.CommandID, DurationMs: duration}

	if err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok {
			ws := exitErr.Sys().(syscall.WaitStatus)
			if ws.Signaled() {
				result.ExitCode = -int(ws.Signal())
				result.SignalName = signalToString(ws.Signal())
				if rc.Cmd.ProcessState != nil && rc.Cmd.ProcessState.ExitCode() == -1 && result.SignalName == "" {
					result.SignalName = "SIGKILL"
				}
			} else {
				result.ExitCode = ws.ExitStatus()
			}
		} else {
			result.ExitCode = -1
			result.Error = err.Error()
		}
	} else {
		result.ExitCode = 0
	}

	if rc.Cmd.ProcessState != nil && rc.Cmd.ProcessState.ExitCode() >= 0 && result.ExitCode < 0 {
		result.ExitCode = rc.Cmd.ProcessState.ExitCode()
	}

	e.mu.Lock()
	delete(e.runningCmds, rc.CommandID)
	e.mu.Unlock()

	e.sendResult(result)
}

func (e *Executor) sendResult(result ExecResult) {
	if e.onResult != nil {
		e.onResult(result)
	}
}

func (e *Executor) streamOutput(commandID string, pipe ioReader, callback func(string, string)) {
	if callback == nil {
		return
	}
	ch := readPipeBinary(pipe)
	for data := range ch {
		callback(commandID, string(data))
	}
}

type ioReader interface {
	Read([]byte) (int, error)
}

func osEnviron() []string {
	return syscall.Environ()
}

func mergeEnv(base []string, extra map[string]string) []string {
	merged := make([]string, len(base))
	copy(merged, base)
	for k, v := range extra {
		merged = append(merged, k+"="+v)
	}
	return merged
}

package cmd

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"syscall"
)

// checkInstanceRunning reports whether a taskpps-agent daemon is already
// running, as recorded in pidFile. The returned pid is whatever was last
// written to the file (0 if the file is missing or unparseable).
//
// Stale PID files (process no longer exists) are treated as "not running"
// so that the next start can overwrite them cleanly.
func checkInstanceRunning(pidFile string) (running bool, pid int, err error) {
	data, err := os.ReadFile(pidFile)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return false, 0, nil
		}
		return false, 0, fmt.Errorf("read pid file %s: %w", pidFile, err)
	}

	raw := strings.TrimSpace(string(data))
	if raw == "" {
		return false, 0, nil
	}

	parsed, err := strconv.Atoi(raw)
	if err != nil {
		// Garbage in the PID file: treat as no running instance so the
		// caller can overwrite it.
		return false, 0, nil
	}

	// 如果是当前进程自身（daemon 模式下子进程在父进程写入 PID 文件后
	// 立即检查实例，会出现 TOCTOU 竞态），不视为已有实例运行。
	if parsed == os.Getpid() {
		return false, 0, nil
	}

	process, err := os.FindProcess(parsed)
	if err != nil {
		return false, parsed, nil
	}

	// Signal 0 does not actually deliver a signal; it only performs the
	// existence / permission check. ESRCH means the process is gone, but
	// EPERM means the process exists and belongs to another user. Treat
	// EPERM as running; otherwise a daemon started as another user (or a
	// non-root status check against root's daemon) is misreported as stale
	// and the next start overwrites its PID file.
	// v2 (2026-12): 之前对所有 Signal(0) 错误一律按“进程不存在”处理，
	// 非 root 用户检查 PID 1 等进程时 EPERM 被误判为 stale。
	if sigErr := process.Signal(syscall.Signal(0)); sigErr != nil {
		if errors.Is(sigErr, syscall.EPERM) {
			return true, parsed, nil
		}
		return false, parsed, nil
	}

	return true, parsed, nil
}

// readPIDFile 解析 PID 文件（去首尾空白，兼容末尾有无换行）。
// v2 (2026-12): status/stop 之前用 data[:len(data)-1] 截断，空文件会 panic，
// 没有换行时会截掉 PID 最后一位。
func readPIDFile(pidFile string) (int, error) {
	data, err := os.ReadFile(pidFile)
	if err != nil {
		return 0, err
	}
	raw := strings.TrimSpace(string(data))
	if raw == "" {
		return 0, errors.New("empty pid file")
	}
	pid, err := strconv.Atoi(raw)
	if err != nil {
		return 0, fmt.Errorf("invalid pid %q: %w", raw, err)
	}
	if pid <= 0 {
		return 0, fmt.Errorf("invalid pid %d", pid)
	}
	return pid, nil
}

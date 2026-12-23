package agent

import (
	"os"
	"path/filepath"
	"testing"
	"unicode/utf8"
)

// TestComplete_UTF16CursorWithChinese 验证前端 UTF-16 光标偏移在 agent 端被正确
// 转换为 UTF-8 字节索引，中文路径前缀补全不会产生非法 UTF-8 字符串。
func TestComplete_UTF16CursorWithChinese(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "文件.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	// 故意用 /bin/sh 初始化，验证补全自动改用 bash 执行 compgen
	e := NewExecutor("/bin/sh", dir, nil, nil, nil)

	line := "cat 文件"
	cursor := len([]rune("cat ")) + 2 // JS: "cat "=4 个 UTF-16 单元，"文件"=2
	result := e.Complete(CompleteRequest{RequestID: "req-utf16", Line: line, Cursor: cursor})

	if result.Error != "" {
		t.Fatalf("expected no error, got %q", result.Error)
	}
	if !utf8.ValidString(result.Prefix) {
		t.Fatalf("prefix is not valid UTF-8: %q", result.Prefix)
	}
	if result.Prefix != "文件" {
		t.Fatalf("expected prefix 文件, got %q", result.Prefix)
	}
	found := false
	for _, c := range result.Candidates {
		if c == "文件.txt" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected 文件.txt in candidates, got %v", result.Candidates)
	}
}

func TestUTF16OffsetToByteIndex(t *testing.T) {
	if got := utf16OffsetToByteIndex("abc", 2); got != 2 {
		t.Fatalf("ascii: want 2, got %d", got)
	}
	if got := utf16OffsetToByteIndex("中文", 1); got != 3 {
		t.Fatalf("chinese: want 3, got %d", got)
	}
	if got := utf16OffsetToByteIndex("😀x", 2); got != 4 {
		t.Fatalf("emoji: want 4, got %d", got)
	}
	if got := utf16OffsetToByteIndex("abc", 99); got != 3 {
		t.Fatalf("overflow: want 3, got %d", got)
	}
}

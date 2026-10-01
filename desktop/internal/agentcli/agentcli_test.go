package agentcli_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/agentcli"
)

// fakeShell writes an executable script that ignores its arguments and runs body.
func fakeShell(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "fakesh")
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func installed(r agentcli.Result) []string {
	var ids []string
	for _, s := range r.CLIs {
		if s.Installed {
			ids = append(ids, s.ID)
		}
	}
	return ids
}

func TestCatalogOrderAndCommands(t *testing.T) {
	var ids []string
	for _, c := range agentcli.Catalog {
		ids = append(ids, c.ID)
	}
	if strings.Join(ids, ",") != "claude,codex,cursor,gemini,opencode" {
		t.Fatalf("catalog = %v", ids)
	}
	c, ok := agentcli.Find("cursor")
	if !ok || c.Binary != "cursor-agent" || c.InstallCommand != "curl https://cursor.com/install -fsS | bash" {
		t.Fatalf("cursor = %+v, %v", c, ok)
	}
	if _, ok := agentcli.Find("nope"); ok {
		t.Fatal("unknown id found")
	}
}

func TestDetectParsesMarkersAndIgnoresNoise(t *testing.T) {
	sh := fakeShell(t, `echo "Welcome to your shell"
printf '__teamup__\tclaude\t/usr/local/bin/claude\n'
printf '__teamup__\tgemini\t/opt/bin/gemini\n'
printf '__teamup__\tcodex\trelative/codex\n'
echo "__teamup__ garbage"`)
	d := &agentcli.Detector{Shell: sh, Timeout: 5 * time.Second}
	r := d.Detect(context.Background(), false)
	if r.Failed {
		t.Fatal("failed")
	}
	if got := strings.Join(installed(r), ","); got != "claude,gemini" {
		t.Fatalf("installed = %s (a relative path does not count)", got)
	}
	if len(r.CLIs) != len(agentcli.Catalog) || r.CLIs[1].ID != "codex" || r.CLIs[1].InstallCommand != "npm install -g @openai/codex" {
		t.Fatalf("clis = %+v", r.CLIs)
	}
}

func TestDetectRunsTheRealScript(t *testing.T) {
	bin := t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	d := &agentcli.Detector{Shell: "/bin/sh", Args: func(s string) []string { return []string{"-c", s} }, Timeout: 5 * time.Second}
	r := d.Detect(context.Background(), false)
	if got := strings.Join(installed(r), ","); got != "codex" {
		t.Fatalf("installed = %s", got)
	}
}

func TestDetectTimeoutFailsFast(t *testing.T) {
	d := &agentcli.Detector{Shell: fakeShell(t, "sleep 10"), Timeout: 200 * time.Millisecond}
	start := time.Now()
	r := d.Detect(context.Background(), false)
	if !r.Failed || len(installed(r)) != 0 || len(r.CLIs) != len(agentcli.Catalog) {
		t.Fatalf("result = %+v", r)
	}
	if time.Since(start) > 3*time.Second {
		t.Fatalf("took %v", time.Since(start))
	}
}

func TestDetectMissingShellFails(t *testing.T) {
	d := &agentcli.Detector{Shell: filepath.Join(t.TempDir(), "nope"), Timeout: time.Second}
	if r := d.Detect(context.Background(), false); !r.Failed {
		t.Fatalf("result = %+v", r)
	}
}

func TestDetectCachesUntilRefresh(t *testing.T) {
	count := filepath.Join(t.TempDir(), "count")
	d := &agentcli.Detector{Shell: fakeShell(t, "echo x >> "+count), Timeout: 5 * time.Second}
	d.Detect(context.Background(), false)
	d.Detect(context.Background(), false)
	d.Detect(context.Background(), true)
	b, _ := os.ReadFile(count)
	if n := strings.Count(string(b), "x"); n != 2 {
		t.Fatalf("shell ran %d times, want 2", n)
	}
}

func TestPromptFlags(t *testing.T) {
	want := map[string]string{"claude": "", "codex": "", "cursor": "", "gemini": "-i", "opencode": "--prompt"}
	for id, flag := range want {
		c, ok := agentcli.Find(id)
		if !ok || c.PromptFlag != flag {
			t.Fatalf("%s: flag = %q, want %q", id, c.PromptFlag, flag)
		}
	}
}

# Terminal embebida y CLIs de agentes (fase 6a) — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** una terminal embebida en el desktop, con pestañas, que abre la CLI de agente que
cada persona tiene instalada (o su comando de instalación) en la carpeta del repo.

**Architecture:** dos paquetes nuevos del desktop: `agentcli` (catálogo y detección vía
shell de login) y `termsvc` (sesiones PTY con `creack/pty`). El bridge los expone como
métodos de Wails y la salida viaja como eventos `terminal:data` / `terminal:exit`. En el
frontend, `TerminalPort` en `WorkspaceClient`, un store propio fuera de `WorkspaceProvider`
y un panel inferior con xterm.js.

**Tech Stack:** Go 1.27, Wails v3 beta.17, `github.com/creack/pty`, `golang.org/x/sys/unix`;
React 19, Vitest, `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-web-links`.

**Spec:** [`docs/superpowers/specs/2026-09-29-terminal-agentes-design.md`](../specs/2026-09-29-terminal-agentes-design.md)

## Global Constraints

- Rama `fase-6-agentes`. Un commit local por tarea. No push, no merge.
- Solo macOS y Linux. En Windows: `Supported()` es `false` y `Open` devuelve `terminal_unsupported`.
- teamup nunca ejecuta un comando de instalación: se escribe en el PTY sin `\r`.
- Nada de la terminal (entrada, salida, rutas) va al server, al oplog ni a logs.
- No se abre ningún puerto.
- La salida de la terminal nunca entra al estado de React.
- Errores al frontend solo con códigos `terminal_failed` / `terminal_unsupported` y mensajes sin rutas.
- Textos de la UI en inglés. Comentarios de código en inglés. Docs en español.
- Agrupado de salida: 16 ms o 32 KB, lo primero. Scrollback: 10 000 líneas. Timeout de detección: 5 s. Cierre: SIGHUP y SIGKILL a los 2 s.
- Catálogo, en este orden:
  `claude` Claude Code `claude` `curl -fsSL https://claude.ai/install.sh | bash`;
  `codex` Codex `codex` `npm install -g @openai/codex`;
  `cursor` Cursor Agent `cursor-agent` `curl https://cursor.com/install -fsS | bash`;
  `gemini` Gemini CLI `gemini` `npm install -g @google/gemini-cli`;
  `opencode` opencode `opencode` `curl -fsSL https://opencode.ai/install | bash`.
- No tocar `agents`, `chat_configs`, `agent_runs` ni la UI de agentes existente. Sin cambios en `server/`.

## Review Focus

- **Salida emitida antes de que el frontend se suscriba** (el prompt inicial llega antes de que `open()` resuelva): no se pierde; el router del cliente la guarda por `id` hasta el primer `onData`. Test en la tarea 5.
- **Cerrar con un agente en primer plano**: el proceso hijo (en su propio grupo por job control) también muere. Test en la tarea 2 (`sleep` en primer plano, luego `Close`, el pid ya no existe).
- **Shell de login que imprime ruido** (motd, avisos del rc) en la detección: se ignora; solo cuentan las líneas con el marcador. Test en la tarea 1.
- **Salida multibyte UTF-8 cortada entre dos fragmentos** (acentos, emojis, cajas de Claude Code): xterm recibe `Uint8Array` y la reensambla; nunca se decodifica a string en el medio. Test en la tarea 5 (el router entrega bytes, no texto).
- **Escribir o redimensionar una sesión ya cerrada** (carrera al cerrar la pestaña): no hay error ni panic. Test en las tareas 2 y 3.

---

### Tarea 1: `agentcli`, catálogo y detección

**Files:**
- Create: `desktop/internal/agentcli/agentcli.go`
- Test: `desktop/internal/agentcli/agentcli_test.go`

**Interfaces:**
- Produces:
  - `type CLI struct { ID, Name, Binary, InstallCommand string }`
  - `var Catalog []CLI` (orden del catálogo)
  - `func Find(id string) (CLI, bool)`
  - `type Status struct { ID string \`json:"id"\`; Name string \`json:"name"\`; Installed bool \`json:"installed"\`; InstallCommand string \`json:"installCommand"\` }`
  - `type Result struct { CLIs []Status \`json:"clis"\`; Failed bool \`json:"failed"\` }`
  - `type Detector struct { Shell string; Args func(script string) []string; Timeout time.Duration }` con `func (d *Detector) Detect(ctx context.Context, refresh bool) Result`

- [ ] **Step 1: Escribir los tests que fallan**

```go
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
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd desktop && go test ./internal/agentcli/`
Expected: FAIL (el paquete no existe).

- [ ] **Step 3: Implementar**

```go
// Package agentcli knows which agent CLIs teamup can open in a terminal and finds out which
// of them are installed. GUI apps started from the Finder do not inherit the user's shell
// PATH, so detection asks the user's login shell.
package agentcli

import (
	"bufio"
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

type CLI struct {
	ID, Name, Binary, InstallCommand string
}

// Catalog is the menu order. Install commands are the vendors' official ones for macOS and Linux.
var Catalog = []CLI{
	{ID: "claude", Name: "Claude Code", Binary: "claude", InstallCommand: "curl -fsSL https://claude.ai/install.sh | bash"},
	{ID: "codex", Name: "Codex", Binary: "codex", InstallCommand: "npm install -g @openai/codex"},
	{ID: "cursor", Name: "Cursor Agent", Binary: "cursor-agent", InstallCommand: "curl https://cursor.com/install -fsS | bash"},
	{ID: "gemini", Name: "Gemini CLI", Binary: "gemini", InstallCommand: "npm install -g @google/gemini-cli"},
	{ID: "opencode", Name: "opencode", Binary: "opencode", InstallCommand: "curl -fsSL https://opencode.ai/install | bash"},
}

func Find(id string) (CLI, bool) {
	for _, c := range Catalog {
		if c.ID == id {
			return c, true
		}
	}
	return CLI{}, false
}

type Status struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Installed      bool   `json:"installed"`
	InstallCommand string `json:"installCommand"`
}

type Result struct {
	CLIs   []Status `json:"clis"`
	Failed bool     `json:"failed"`
}

const marker = "__teamup__"

// Detector runs one login shell per detection and caches the answer for the app's lifetime.
type Detector struct {
	Shell   string                      // "" means $SHELL, then /bin/sh
	Args    func(script string) []string // "" means -lic <script>
	Timeout time.Duration               // 0 means 5s

	mu     sync.Mutex
	cached *Result
}

func (d *Detector) Detect(ctx context.Context, refresh bool) Result {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.cached != nil && !refresh {
		return *d.cached
	}
	found, err := d.run(ctx)
	r := Result{Failed: err != nil}
	for _, c := range Catalog {
		r.CLIs = append(r.CLIs, Status{ID: c.ID, Name: c.Name, Installed: found[c.Binary], InstallCommand: c.InstallCommand})
	}
	d.cached = &r
	return r
}

func (d *Detector) run(ctx context.Context) (map[string]bool, error) {
	var names []string
	for _, c := range Catalog {
		names = append(names, c.Binary)
	}
	script := "for b in " + strings.Join(names, " ") +
		`; do p=$(command -v "$b" 2>/dev/null) && printf '` + marker + `\t%s\t%s\n' "$b" "$p"; done`
	args := []string{"-lic", script}
	if d.Args != nil {
		args = d.Args(script)
	}
	timeout := d.Timeout
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, shellPath(d.Shell), args...)
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	// An interactive shell may spawn children; kill the whole group on timeout.
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = time.Second
	runErr := cmd.Run()

	found := map[string]bool{}
	sc := bufio.NewScanner(&out)
	for sc.Scan() {
		parts := strings.Split(sc.Text(), "\t")
		if len(parts) == 3 && parts[0] == marker && filepath.IsAbs(parts[2]) {
			found[parts[1]] = true
		}
	}
	// A shell whose rc file exits non-zero still answered; only no answer at all is a failure.
	if runErr != nil && (ctx.Err() != nil || len(found) == 0 && cmd.ProcessState == nil) {
		return nil, runErr
	}
	return found, nil
}

func shellPath(s string) string {
	if s != "" {
		return s
	}
	if env := os.Getenv("SHELL"); env != "" {
		return env
	}
	return "/bin/sh"
}
```

Nota: `syscall.SysProcAttr{Setpgid}` y `syscall.Kill` no existen en Windows. Poner
`//go:build !windows` en `agentcli.go` y crear `desktop/internal/agentcli/agentcli_windows.go`
con el mismo `Catalog`, `Find`, tipos y un `Detect` que devuelve todas como no instaladas y
`Failed: false`. Para no duplicar el catálogo, mover `CLI`, `Catalog`, `Find`, `Status`,
`Result` y `Detector` (struct y `Detect`) a `agentcli.go` sin build tag, y dejar solo
`func (d *Detector) run(...)` en `run_unix.go` (`//go:build !windows`) y
`run_windows.go` (`return map[string]bool{}, nil`).

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd desktop && go test ./internal/agentcli/ && GOOS=windows go vet ./internal/agentcli/`
Expected: PASS y vet sin errores.

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/agentcli
git commit -m "feat(desktop): catálogo y detección de CLIs de agentes (fase 6a)"
```

---

### Tarea 2: `termsvc`, sesiones PTY

**Files:**
- Create: `desktop/internal/termsvc/termsvc.go` (tipos, `Service`, `New`, `Write`, `Resize`, `Close`, `CloseAll`, `List`, agrupado de salida; sin build tag)
- Create: `desktop/internal/termsvc/pty_unix.go` (`//go:build !windows`: arranque del PTY, foreground pgrp, señales)
- Create: `desktop/internal/termsvc/pty_windows.go` (`Supported() == false`, `start` devuelve `ErrUnsupported`)
- Test: `desktop/internal/termsvc/termsvc_test.go` (`//go:build !windows`)
- Modify: `desktop/go.mod`, `desktop/go.sum` (`go get github.com/creack/pty@latest`; `golang.org/x/sys` pasa a directa)

**Interfaces:**
- Produces:
  - `type Emitter interface { Emit(name string, data any) }` (lo cumple `syncsvc.Emitter` y el `recorder` de los tests del bridge)
  - `type Info struct { ID string \`json:"id"\`; CLI string \`json:"cli"\`; Title string \`json:"title"\`; Active bool \`json:"active"\` }`
  - `type OpenOptions struct { CLI, Title, Dir, Input, Notice string; Cols, Rows int }`
  - `type Options struct { Shell string; Flush time.Duration; MaxChunk int; KillAfter time.Duration }` (ceros = `$SHELL`/`/bin/sh`, 16 ms, 32 KiB, 2 s)
  - `func New(emit Emitter, opts Options) *Service`
  - `func (s *Service) Supported() bool`
  - `func (s *Service) Open(o OpenOptions) (Info, error)`
  - `func (s *Service) Write(id, data string)`, `Resize(id string, cols, rows int)`, `Close(id string)`, `CloseAll()`, `List() []Info`
  - `var ErrUnsupported = errors.New("termsvc: terminals are not supported on this platform")`
  - Eventos: `"terminal:data"` con `Data{ID string \`json:"id"\`; Data []byte \`json:"data"\`}` (Go serializa `[]byte` como base64) y `"terminal:exit"` con `Exit{ID string \`json:"id"\`; Code int \`json:"code"\`}`.

- [ ] **Step 1: Escribir los tests que fallan**

```go
//go:build !windows

package termsvc_test

import (
	"bytes"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/termsvc"
)

type sink struct {
	mu    sync.Mutex
	out   map[string]*bytes.Buffer
	exits map[string]int
	sizes []int
}

func newSink() *sink { return &sink{out: map[string]*bytes.Buffer{}, exits: map[string]int{}} }

func (s *sink) Emit(name string, data any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch d := data.(type) {
	case termsvc.Data:
		if s.out[d.ID] == nil {
			s.out[d.ID] = &bytes.Buffer{}
		}
		s.out[d.ID].Write(d.Data)
		s.sizes = append(s.sizes, len(d.Data))
	case termsvc.Exit:
		s.exits[d.ID] = d.Code
	}
}

func (s *sink) text(id string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.out[id] == nil {
		return ""
	}
	return s.out[id].String()
}

func (s *sink) exit(id string) (int, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.exits[id]
	return c, ok
}

func eventually(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func open(t *testing.T, s *termsvc.Service, o termsvc.OpenOptions) termsvc.Info {
	t.Helper()
	if o.Dir == "" {
		o.Dir = t.TempDir()
	}
	if o.Cols == 0 {
		o.Cols, o.Rows = 80, 24
	}
	info, err := s.Open(o)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close(info.ID) })
	return info
}

func service(t *testing.T, em termsvc.Emitter, opts termsvc.Options) *termsvc.Service {
	t.Helper()
	if opts.Shell == "" {
		opts.Shell = "/bin/sh"
	}
	s := termsvc.New(em, opts)
	t.Cleanup(s.CloseAll)
	return s
}

func TestOpenRunsInDirAndEchoes(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	dir := t.TempDir()
	info := open(t, s, termsvc.OpenOptions{Title: "Shell", Dir: dir})
	if info.ID == "" || info.Title != "Shell" || info.CLI != "" {
		t.Fatalf("info = %+v", info)
	}
	s.Write(info.ID, "pwd; echo hi-$((40+2))\r")
	eventually(t, "output", func() bool { return strings.Contains(em.text(info.ID), "hi-42") })
	if !strings.Contains(em.text(info.ID), dir) {
		t.Fatalf("output %q does not show the working directory %q", em.text(info.ID), dir)
	}
}

func TestInputIsTypedOnStart(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	submitted := open(t, s, termsvc.OpenOptions{Input: "echo ran-$((1+1))\r"})
	eventually(t, "submitted input ran", func() bool { return strings.Contains(em.text(submitted.ID), "ran-2") })

	pending := open(t, s, termsvc.OpenOptions{Input: "echo never-$((2+2))"})
	eventually(t, "input echoed", func() bool { return strings.Contains(em.text(pending.ID), "echo never-$((2+2))") })
	time.Sleep(300 * time.Millisecond)
	if strings.Contains(em.text(pending.ID), "never-4") {
		t.Fatal("input without \\r was executed")
	}
}

func TestNoticeComesFirst(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	info := open(t, s, termsvc.OpenOptions{Notice: "The repository folder does not exist; starting in ~"})
	eventually(t, "notice", func() bool {
		return strings.HasPrefix(em.text(info.ID), "The repository folder does not exist; starting in ~\r\n")
	})
}

func TestExitCodeIsEmittedAndSessionRemoved(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "exit 3\r")
	eventually(t, "exit", func() bool { _, ok := em.exit(info.ID); return ok })
	if code, _ := em.exit(info.ID); code != 3 {
		t.Fatalf("code = %d", code)
	}
	if len(s.List()) != 0 {
		t.Fatalf("list = %+v", s.List())
	}
	s.Write(info.ID, "echo late\r") // unknown session: ignored, no panic
	s.Resize(info.ID, 100, 30)
	s.Close(info.ID)
}

func TestResizeReachesTheShell(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	info := open(t, s, termsvc.OpenOptions{})
	s.Resize(info.ID, 123, 45)
	s.Write(info.ID, "stty size\r")
	eventually(t, "new size", func() bool { return strings.Contains(em.text(info.ID), "45 123") })
}

func TestActiveWhileAForegroundProgramRuns(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	info := open(t, s, termsvc.OpenOptions{CLI: "claude", Title: "Claude Code"})
	eventually(t, "prompt", func() bool { return em.text(info.ID) != "" })
	if l := s.List(); len(l) != 1 || l[0].Active || l[0].CLI != "claude" {
		t.Fatalf("idle list = %+v", l)
	}
	s.Write(info.ID, "sleep 30\r")
	eventually(t, "active", func() bool { l := s.List(); return len(l) == 1 && l[0].Active })
}

func TestCloseKillsTheForegroundProgram(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{KillAfter: 500 * time.Millisecond})
	info := open(t, s, termsvc.OpenOptions{})
	// The child ignores SIGHUP so only the SIGKILL fallback can end it.
	// printf builds "pid=" at run time, so the echoed command line never matches.
	s.Write(info.ID, "sh -c 'trap \"\" HUP; printf \"p%sd=%s\\n\" i $$; exec sleep 300'\r")
	pidRe := regexp.MustCompile(`pid=(\d+)`)
	var pid int
	eventually(t, "child pid", func() bool {
		m := pidRe.FindStringSubmatch(em.text(info.ID))
		if m == nil {
			return false
		}
		pid, _ = strconv.Atoi(m[1])
		return pid > 0
	})
	s.Close(info.ID)
	eventually(t, "child gone", func() bool { return syscall.Kill(pid, 0) != nil })
	eventually(t, "exit event", func() bool { _, ok := em.exit(info.ID); return ok })
}

func TestOutputIsChunkedBySize(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{MaxChunk: 1024, Flush: time.Second})
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "i=0; while [ $i -lt 400 ]; do echo 0123456789abcdef; i=$((i+1)); done; echo done-$((5*5))\r")
	eventually(t, "all output", func() bool { return strings.Contains(em.text(info.ID), "done-25") })
	em.mu.Lock()
	defer em.mu.Unlock()
	for _, n := range em.sizes {
		if n > 1024 {
			t.Fatalf("chunk of %d bytes exceeds MaxChunk", n)
		}
	}
}

func TestOpenFailsWithABadShell(t *testing.T) {
	s := service(t, newSink(), termsvc.Options{Shell: "/nonexistent/shell"})
	if _, err := s.Open(termsvc.OpenOptions{Dir: t.TempDir(), Cols: 80, Rows: 24}); err == nil {
		t.Fatal("expected an error")
	}
	if !s.Supported() {
		t.Fatal("unix must be supported")
	}
}
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd desktop && go test ./internal/termsvc/`
Expected: FAIL (el paquete no existe).

- [ ] **Step 3: Implementar `termsvc.go`**

```go
// Package termsvc runs the embedded terminal's sessions: one login shell per tab on a
// pseudo-terminal, with its output batched into Wails events. Sessions are local to this
// device; nothing here talks to the server or logs what goes through the terminal.
package termsvc

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"sync"
	"time"
)

var ErrUnsupported = errors.New("termsvc: terminals are not supported on this platform")

type Emitter interface{ Emit(name string, data any) }

type Info struct {
	ID     string `json:"id"`
	CLI    string `json:"cli"`
	Title  string `json:"title"`
	Active bool   `json:"active"`
}

type Data struct {
	ID   string `json:"id"`
	Data []byte `json:"data"` // base64 in JSON
}

type Exit struct {
	ID   string `json:"id"`
	Code int    `json:"code"`
}

type OpenOptions struct {
	CLI, Title string
	Dir        string
	Input      string // typed into the shell as soon as it starts
	Notice     string // shown before the prompt
	Cols, Rows int
}

type Options struct {
	Shell     string
	Flush     time.Duration
	MaxChunk  int
	KillAfter time.Duration
}

type Service struct {
	emit Emitter
	opts Options

	mu       sync.Mutex
	sessions map[string]*session
}

func New(emit Emitter, opts Options) *Service {
	if opts.Shell == "" {
		opts.Shell = os.Getenv("SHELL")
	}
	if opts.Shell == "" {
		opts.Shell = "/bin/sh"
	}
	if opts.Flush <= 0 {
		opts.Flush = 16 * time.Millisecond
	}
	if opts.MaxChunk <= 0 {
		opts.MaxChunk = 32 << 10
	}
	if opts.KillAfter <= 0 {
		opts.KillAfter = 2 * time.Second
	}
	return &Service{emit: emit, opts: opts, sessions: map[string]*session{}}
}

func (s *Service) Open(o OpenOptions) (Info, error) {
	id := newID()
	if o.Notice != "" {
		s.emit.Emit("terminal:data", Data{ID: id, Data: []byte(o.Notice + "\r\n")})
	}
	p, err := start(s.opts.Shell, o.Dir, o.Cols, o.Rows)
	if err != nil {
		return Info{}, err
	}
	sess := &session{info: Info{ID: id, CLI: o.CLI, Title: o.Title}, proc: p}
	s.mu.Lock()
	s.sessions[id] = sess
	s.mu.Unlock()
	go s.pump(sess)
	if o.Input != "" {
		_, _ = p.write([]byte(o.Input))
	}
	return sess.info, nil
}

func (s *Service) get(id string) *session {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sessions[id]
}

func (s *Service) Write(id, data string) {
	if sess := s.get(id); sess != nil {
		_, _ = sess.proc.write([]byte(data))
	}
}

func (s *Service) Resize(id string, cols, rows int) {
	if sess := s.get(id); sess != nil && cols > 0 && rows > 0 {
		_ = sess.proc.resize(cols, rows)
	}
}

func (s *Service) Close(id string) {
	if sess := s.get(id); sess != nil {
		sess.proc.terminate(s.opts.KillAfter)
	}
}

// CloseAll ends every session and waits until their exit events went out.
func (s *Service) CloseAll() {
	s.mu.Lock()
	all := make([]*session, 0, len(s.sessions))
	for _, sess := range s.sessions {
		all = append(all, sess)
	}
	s.mu.Unlock()
	var wg sync.WaitGroup
	for _, sess := range all {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sess.proc.terminate(s.opts.KillAfter)
			<-sess.proc.done()
		}()
	}
	wg.Wait()
}

func (s *Service) List() []Info {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Info, 0, len(s.sessions))
	for _, sess := range s.sessions {
		info := sess.info
		info.Active = sess.proc.busy()
		out = append(out, info)
	}
	return out
}

type session struct {
	info Info
	proc *proc
}

// pump batches the PTY output: a chunk goes out after Flush, or as soon as it reaches
// MaxChunk bytes, whichever comes first. The reader never decodes the bytes, so a UTF-8
// sequence split across two chunks reaches xterm intact.
func (s *Service) pump(sess *session) {
	reads := make(chan []byte, 64)
	go func() {
		defer close(reads)
		buf := make([]byte, s.opts.MaxChunk)
		for {
			n, err := sess.proc.read(buf)
			if n > 0 {
				reads <- append([]byte(nil), buf[:n]...)
			}
			if err != nil {
				return
			}
		}
	}()

	var pending []byte
	timer := time.NewTimer(time.Hour)
	timer.Stop()
	flush := func() {
		for len(pending) > 0 {
			n := min(len(pending), s.opts.MaxChunk)
			s.emit.Emit("terminal:data", Data{ID: sess.info.ID, Data: pending[:n]})
			pending = pending[n:]
		}
		pending = nil
	}
	for {
		select {
		case b, ok := <-reads:
			if !ok {
				flush()
				code := sess.proc.wait()
				s.mu.Lock()
				delete(s.sessions, sess.info.ID)
				s.mu.Unlock()
				s.emit.Emit("terminal:exit", Exit{ID: sess.info.ID, Code: code})
				return
			}
			if len(pending) == 0 {
				timer.Reset(s.opts.Flush)
			}
			pending = append(pending, b...)
			if len(pending) >= s.opts.MaxChunk {
				flush()
			}
		case <-timer.C:
			flush()
		}
	}
}

func newID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return "term-" + hex.EncodeToString(b)
}
```

- [ ] **Step 4: Implementar `pty_unix.go`**

```go
//go:build !windows

package termsvc

import (
	"errors"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

func (s *Service) Supported() bool { return true }

type proc struct {
	cmd  *exec.Cmd
	tty  *os.File
	once sync.Once
	exit chan struct{}
	code int
}

func start(shell, dir string, cols, rows int) (*proc, error) {
	cmd := exec.Command(shell, "-l")
	cmd.Dir = dir
	// PWD keeps the path as given (e.g. /var/... on macOS, not /private/var/...).
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "PWD="+dir)
	tty, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	if err != nil {
		return nil, err
	}
	p := &proc{cmd: cmd, tty: tty, exit: make(chan struct{})}
	go func() {
		err := cmd.Wait()
		p.code = exitCode(err)
		close(p.exit)
	}()
	return p, nil
}

func exitCode(err error) int {
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return ee.ExitCode()
	}
	if err != nil {
		return -1
	}
	return 0
}

func (p *proc) read(b []byte) (int, error)  { return p.tty.Read(b) }
func (p *proc) write(b []byte) (int, error) { return p.tty.Write(b) }

func (p *proc) resize(cols, rows int) error {
	return pty.Setsize(p.tty, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
}

func (p *proc) done() <-chan struct{} { return p.exit }

// wait returns the shell's exit code once it has been reaped, then releases the PTY.
func (p *proc) wait() int {
	<-p.exit
	_ = p.tty.Close()
	return p.code
}

// busy reports whether a program other than the shell owns the terminal's foreground.
func (p *proc) busy() bool {
	pgrp, err := unix.IoctlGetInt(int(p.tty.Fd()), unix.TIOCGPGRP)
	return err == nil && pgrp != p.cmd.Process.Pid
}

// terminate hangs up the shell's session: SIGHUP to the shell and to the foreground job
// (job control puts it in its own group), then SIGKILL to both after killAfter.
func (p *proc) terminate(killAfter time.Duration) {
	p.once.Do(func() {
		shell := p.cmd.Process.Pid
		fg, err := unix.IoctlGetInt(int(p.tty.Fd()), unix.TIOCGPGRP)
		groups := []int{shell}
		if err == nil && fg > 0 && fg != shell {
			groups = append(groups, fg)
		}
		for _, g := range groups {
			_ = syscall.Kill(-g, syscall.SIGHUP)
		}
		go func() {
			select {
			case <-p.exit:
			case <-time.After(killAfter):
			}
			// The foreground job may outlive the shell; always make sure it is gone.
			for _, g := range groups {
				_ = syscall.Kill(-g, syscall.SIGKILL)
			}
		}()
	})
}
```

Nota: en Linux, al morir el shell, `read` devuelve `EIO` en vez de `io.EOF`; `pump` trata
cualquier error de lectura como fin, así que no hace falta distinguirlos. Si el test de
`TestCloseKillsTheForegroundProgram` muestra que el hijo sobrevive porque el SIGKILL corre
antes de leer su grupo, capturar `fg` antes del SIGHUP (como está) y no después.

- [ ] **Step 5: Implementar `pty_windows.go`**

```go
//go:build windows

package termsvc

import "time"

func (s *Service) Supported() bool { return false }

type proc struct{}

func start(string, string, int, int) (*proc, error) { return nil, ErrUnsupported }

func (p *proc) read([]byte) (int, error)  { return 0, ErrUnsupported }
func (p *proc) write([]byte) (int, error) { return 0, ErrUnsupported }
func (p *proc) resize(int, int) error     { return ErrUnsupported }
func (p *proc) done() <-chan struct{}     { c := make(chan struct{}); close(c); return c }
func (p *proc) wait() int                 { return -1 }
func (p *proc) busy() bool                { return false }
func (p *proc) terminate(time.Duration)   {}
```

- [ ] **Step 6: Dependencias, tests y vet de Windows**

Run:
```bash
cd desktop && go get github.com/creack/pty@latest && go mod tidy
go test ./internal/termsvc/ -count=3
GOOS=windows go vet ./internal/termsvc/
```
Expected: PASS tres veces seguidas (sin flakiness) y vet sin errores.

- [ ] **Step 7: Commit**

```bash
git add desktop/internal/termsvc desktop/go.mod desktop/go.sum
git commit -m "feat(desktop): sesiones de terminal sobre PTY (fase 6a)"
```

---

### Tarea 3: bridge, shim y cierre de la app

**Files:**
- Create: `desktop/internal/bridge/terminal.go`
- Test: `desktop/internal/bridge/terminal_test.go`
- Modify: `desktop/internal/bridge/bridge.go` (campos `Terminals`, `CLIs`; `New` los crea)
- Modify: `desktop/internal/bridge/bridge_test.go` (`TestMethodSetMatchesBridgeApi`)
- Modify: `desktop/internal/shell/bridgeshim.go` (`Methods`)
- Modify: `desktop/cmd/teamup/main.go` (aviso al cerrar y `CloseAll` al salir)

**Interfaces:**
- Consumes: `agentcli.Detector`, `agentcli.Find`, `agentcli.Result`; `termsvc.New`, `termsvc.Service`, `termsvc.OpenOptions`, `termsvc.Info`, `termsvc.ErrUnsupported`.
- Produces (métodos Wails, nombres exactos que usa la tarea 5):
  - `TerminalSupported() bool`
  - `AgentCLIs(refresh bool) agentcli.Result` → JSON `{ clis: [{id,name,installed,installCommand}], failed }`
  - `TerminalOpen(cli string, cols, rows int) (termsvc.Info, error)` → JSON `{ id, cli, title, active }`
  - `TerminalWrite(id, data string)`
  - `TerminalResize(id string, cols, rows int)`
  - `TerminalClose(id string)`
  - `TerminalList() []termsvc.Info`
  - Campos exportados (no se bindean): `Terminals *termsvc.Service`, `CLIs *agentcli.Detector`.

- [ ] **Step 1: Escribir los tests que fallan**

```go
//go:build !windows

package bridge_test

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/agentcli"
	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
	"github.com/frannpineroo/teamup/desktop/internal/termsvc"
)

// capture keeps terminal output per session, on top of the plain recorder.
type capture struct {
	recorder
	data map[string][]byte
}

func (c *capture) Emit(name string, data any) {
	c.recorder.Emit(name, data)
	if d, ok := data.(termsvc.Data); ok {
		c.mu.Lock()
		c.data[d.ID] = append(c.data[d.ID], d.Data...)
		c.mu.Unlock()
	}
}

func (c *capture) text(id string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return string(c.data[id])
}

func terminalBridge(t *testing.T) (*bridge.Bridge, *capture) {
	t.Helper()
	b := gitBridge(t)
	em := &capture{data: map[string][]byte{}}
	// An interactive sh with a bare PATH: no login profile, so a real "claude" on the
	// developer's machine can never start from these tests.
	tsh := filepath.Join(t.TempDir(), "testsh")
	if err := os.WriteFile(tsh, []byte("#!/bin/sh\nPATH=/usr/bin:/bin; export PATH\nexec /bin/sh -i\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	b.Terminals = termsvc.New(em, termsvc.Options{Shell: tsh})
	t.Cleanup(b.Terminals.CloseAll)
	sh := filepath.Join(t.TempDir(), "fakesh")
	body := "#!/bin/sh\nprintf '__teamup__\\tclaude\\t/usr/local/bin/claude\\n'\n"
	if err := os.WriteFile(sh, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	b.CLIs = &agentcli.Detector{Shell: sh, Timeout: 5 * time.Second}
	return b, em
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestAgentCLIsReportsDetection(t *testing.T) {
	b, _ := terminalBridge(t)
	r := b.AgentCLIs(false)
	if r.Failed || len(r.CLIs) != 5 || !r.CLIs[0].Installed || r.CLIs[1].Installed {
		t.Fatalf("result = %+v", r)
	}
	if !b.TerminalSupported() {
		t.Fatal("unsupported on unix")
	}
}

func TestTerminalOpenShellStartsInHomeWithoutAFolder(t *testing.T) {
	b, em := terminalBridge(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	info, err := b.TerminalOpen("", 80, 24)
	if err != nil || info.Title != "Shell" || info.CLI != "" {
		t.Fatalf("open = %+v, %v", info, err)
	}
	b.TerminalWrite(info.ID, "pwd\r")
	waitFor(t, "pwd", func() bool { return contains(em.text(info.ID), home) })
}

func TestTerminalOpenUsesTheLinkedFolder(t *testing.T) {
	b, em := terminalBridge(t)
	root := initRepo(t, t.TempDir())
	if _, err := b.OpenWorkspace(root); err != nil {
		t.Fatal(err)
	}
	info, err := b.TerminalOpen("", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	b.TerminalWrite(info.ID, "pwd\r")
	waitFor(t, "pwd", func() bool { return contains(em.text(info.ID), root) })
}

func TestTerminalOpenWarnsWhenTheFolderIsMissing(t *testing.T) {
	b, em := terminalBridge(t)
	root := initRepo(t, filepath.Join(t.TempDir(), "repo"))
	if _, err := b.OpenWorkspace(root); err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(root); err != nil {
		t.Fatal(err)
	}
	info, err := b.TerminalOpen("", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "notice", func() bool {
		return contains(em.text(info.ID), "The repository folder does not exist; starting in ~")
	})
}

func TestTerminalOpenTypesTheCLIOrItsInstallCommand(t *testing.T) {
	b, em := terminalBridge(t)
	claude, err := b.TerminalOpen("claude", 80, 24)
	if err != nil || claude.Title != "Claude Code" || claude.CLI != "claude" {
		t.Fatalf("claude = %+v, %v", claude, err)
	}
	// "claude" is not really installed here, so the shell answers "not found": proof it ran.
	waitFor(t, "claude ran", func() bool { return contains(em.text(claude.ID), "claude") && contains(em.text(claude.ID), "not found") })

	codex, err := b.TerminalOpen("codex", 80, 24)
	if err != nil || codex.Title != "Codex" {
		t.Fatalf("codex = %+v, %v", codex, err)
	}
	waitFor(t, "install command typed", func() bool { return contains(em.text(codex.ID), "npm install -g @openai/codex") })
	time.Sleep(300 * time.Millisecond)
	if contains(em.text(codex.ID), "not found") || contains(em.text(codex.ID), "npm ERR") {
		t.Fatalf("install command was executed: %q", em.text(codex.ID))
	}
}

func TestTerminalErrors(t *testing.T) {
	b, _ := terminalBridge(t)
	_, err := b.TerminalOpen("nope", 80, 24)
	assertCode(t, err, "terminal_failed")

	b.Terminals = termsvc.New(&recorder{}, termsvc.Options{Shell: "/nonexistent/shell"})
	_, err = b.TerminalOpen("", 80, 24)
	assertCode(t, err, "terminal_failed")
	if e := err.Error(); contains(e, "/nonexistent") {
		t.Fatalf("error leaks a path: %s", e)
	}
}

func TestTerminalListAndClose(t *testing.T) {
	b, _ := terminalBridge(t)
	info, err := b.TerminalOpen("", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	if l := b.TerminalList(); len(l) != 1 || l[0].ID != info.ID {
		t.Fatalf("list = %+v", l)
	}
	b.TerminalClose(info.ID)
	waitFor(t, "closed", func() bool { return len(b.TerminalList()) == 0 })
	b.TerminalWrite(info.ID, "x")   // closed session: ignored
	b.TerminalResize(info.ID, 1, 1) // closed session: ignored
	b.TerminalClose(info.ID)
}

func contains(s, sub string) bool { return len(sub) > 0 && len(s) >= len(sub) && indexOf(s, sub) >= 0 }

func indexOf(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}
```

(Si `strings` ya está importado en el paquete de tests, usar `strings.Contains` y borrar
`contains`/`indexOf`.)

Actualizar la lista de `TestMethodSetMatchesBridgeApi` en `bridge_test.go` (orden
alfabético, como `reflect` la devuelve):

```go
	want := []string{"AcceptInvitation", "AgentCLIs", "CloneWorkspace", "CreateAgent", "CreateInvitation",
		"GitBranches", "GitDiff", "GitFile", "GitHead", "GitStatus", "GitTree",
		"ListAgents", "ListMembers",
		"Mutate", "OpenWorkspace", "PickWorkspaceFolder", "PublishPresence", "Resume",
		"Session", "SignIn", "SignOut", "Snapshot",
		"TerminalClose", "TerminalList", "TerminalOpen", "TerminalResize", "TerminalSupported", "TerminalWrite",
		"Typing", "WorkspaceFolder"}
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd desktop && go test ./internal/bridge/ ./internal/shell/`
Expected: FAIL (métodos y campos inexistentes).

- [ ] **Step 3: Campos en `Bridge` y creación en `New`** (`bridge.go`)

Agregar al struct, después de `PickFolder`:

```go
	// Terminals and CLIs back the embedded terminal. Fields, not methods, so they are not
	// bound on window.teamup; main uses Terminals to close sessions on quit, and tests
	// swap both.
	Terminals *termsvc.Service
	CLIs      *agentcli.Detector
```

Y en `New`:

```go
func New(a *auth.Client, st localstore.Store, serverURL string, emit syncsvc.Emitter) *Bridge {
	return &Bridge{auth: a, store: st, serverURL: serverURL, emit: emit, workspaces: map[string]*syncsvc.Workspace{},
		Terminals: termsvc.New(emit, termsvc.Options{}), CLIs: &agentcli.Detector{}}
}
```

- [ ] **Step 4: Implementar `terminal.go`**

```go
package bridge

import (
	"context"
	"errors"
	"os"

	"github.com/frannpineroo/teamup/desktop/internal/agentcli"
	"github.com/frannpineroo/teamup/desktop/internal/termsvc"
)

const missingFolderNotice = "The repository folder does not exist; starting in ~"

var (
	errTerminalFailed      = &Error{Code: "terminal_failed", Message: "could not start the terminal"}
	errTerminalUnsupported = &Error{Code: "terminal_unsupported", Message: "the terminal is not available on this platform"}
)

func (b *Bridge) TerminalSupported() bool { return b.Terminals.Supported() }

func (b *Bridge) AgentCLIs(refresh bool) agentcli.Result {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return b.CLIs.Detect(ctx, refresh)
}

// TerminalOpen starts a shell in the active workspace's clone (or ~). With a cli id it
// types that CLI's binary and Enter when it is installed, or only its install command
// when it is not: teamup never runs an install on its own.
func (b *Bridge) TerminalOpen(cli string, cols, rows int) (termsvc.Info, error) {
	if !b.Terminals.Supported() {
		return termsvc.Info{}, errTerminalUnsupported
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	opts := termsvc.OpenOptions{CLI: cli, Title: "Shell", Cols: cols, Rows: rows}
	if cli != "" {
		c, ok := agentcli.Find(cli)
		if !ok {
			return termsvc.Info{}, errTerminalFailed
		}
		opts.Title = c.Name
		opts.Input = c.InstallCommand
		for _, s := range b.CLIs.Detect(ctx, false).CLIs {
			if s.ID == cli && s.Installed {
				opts.Input = c.Binary + "\r"
			}
		}
	}
	opts.Dir, opts.Notice = b.terminalDir(ctx)
	info, err := b.Terminals.Open(opts)
	if errors.Is(err, termsvc.ErrUnsupported) {
		return termsvc.Info{}, errTerminalUnsupported
	}
	if err != nil {
		return termsvc.Info{}, errTerminalFailed
	}
	return info, nil
}

// terminalDir is the linked clone when there is one, else the home folder.
func (b *Bridge) terminalDir(ctx context.Context) (dir, notice string) {
	home, _ := os.UserHomeDir()
	id := b.activeID()
	if id == "" {
		return home, ""
	}
	path, ok, err := b.store.WorkspaceFolder(ctx, id)
	if err != nil || !ok {
		return home, ""
	}
	if st, err := os.Stat(path); err != nil || !st.IsDir() {
		return home, missingFolderNotice
	}
	return path, ""
}

func (b *Bridge) TerminalWrite(id, data string)                { b.Terminals.Write(id, data) }
func (b *Bridge) TerminalResize(id string, cols, rows int)     { b.Terminals.Resize(id, cols, rows) }
func (b *Bridge) TerminalClose(id string)                      { b.Terminals.Close(id) }
func (b *Bridge) TerminalList() []termsvc.Info                 { return b.Terminals.List() }
```

- [ ] **Step 5: Shim** (`desktop/internal/shell/bridgeshim.go`)

```go
var Methods = []string{"Session", "SignIn", "SignOut", "Snapshot", "Mutate", "PublishPresence",
	"Typing", "Resume", "GitTree", "GitFile", "GitDiff", "GitStatus", "GitBranches", "GitHead",
	"OpenWorkspace", "PickWorkspaceFolder", "WorkspaceFolder", "CloneWorkspace", "ListMembers", "ListAgents", "CreateAgent",
	"CreateInvitation", "AcceptInvitation",
	"TerminalSupported", "AgentCLIs", "TerminalOpen", "TerminalWrite", "TerminalResize", "TerminalClose", "TerminalList"}
```

- [ ] **Step 6: Correr los tests**

Run: `cd desktop && go test ./internal/bridge/ ./internal/shell/`
Expected: PASS.

- [ ] **Step 7: Aviso al cerrar en `main.go`**

Reemplazar la creación de la ventana y agregar el aviso. `confirmQuit` decide una sola vez
por intento de cierre; `quitting` evita volver a preguntar cuando el propio aviso llama a
`app.Quit()`.

```go
	var quitting atomic.Bool
	// confirmQuit asks before ending terminals that are running a program. It returns
	// true when nothing is running; otherwise it shows the dialog, returns false, and the
	// dialog's Quit button closes everything and quits.
	confirmQuit := func() bool {
		if quitting.Load() {
			return true
		}
		active := 0
		for _, t := range br.TerminalList() {
			if t.Active {
				active++
			}
		}
		if active == 0 {
			return true
		}
		msg := fmt.Sprintf("%d terminals are still running. Quit anyway?", active)
		if active == 1 {
			msg = "1 terminal is still running. Quit anyway?"
		}
		d := app.Dialog.Question().SetTitle("teamup").SetMessage(msg)
		quit := d.AddButton("Quit")
		quit.OnClick(func() {
			quitting.Store(true)
			br.Terminals.CloseAll()
			app.Quit()
		})
		cancelBtn := d.AddButton("Cancel")
		d.SetDefaultButton(cancelBtn)
		d.SetCancelButton(cancelBtn)
		d.Show()
		return false
	}

	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:  "teamup",
		Width:  1280,
		Height: 800,
		URL:    "/",
	})
	win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if !confirmQuit() {
			e.Cancel()
		}
	})
	return app.Run()
```

En `application.Options` sumar:

```go
		ShouldQuit: func() bool { return confirmQuit() },
		OnShutdown: func() { br.Terminals.CloseAll() },
```

Como `confirmQuit` usa `app`, declararla como `var confirmQuit func() bool` antes de
`application.New` y asignarla después; `ShouldQuit` la llama a través de la variable.
Imports nuevos: `fmt`, `sync/atomic`, `github.com/wailsapp/wails/v3/pkg/events`.

- [ ] **Step 8: Compilar y probar el cierre en la app**

Run:
```bash
cd desktop && go build ./... && go vet ./... && go test ./...
```
Expected: todo PASS. La prueba manual del diálogo queda para la tarea 9 (la UI todavía no
abre terminales).

- [ ] **Step 9: Commit**

```bash
git add desktop/internal/bridge desktop/internal/shell desktop/cmd/teamup/main.go
git commit -m "feat(desktop): métodos de terminal en el bridge y aviso al cerrar (fase 6a)"
```

---

### Tarea 4: specs normativas

**Files:**
- Modify: `shared/api.md` (interfaz `WorkspaceClient` y `TerminalPort`, cerca de la línea 293-340)
- Modify: `shared/entities.md` (sección "Not persisted")

**Interfaces:**
- Produces: el contrato que implementa la tarea 5 (mismo texto que el spec, sección "Puerto").

- [ ] **Step 1: `shared/api.md`**

En la interfaz `WorkspaceClient`, debajo de `git: GitPort`, agregar `terminal: TerminalPort`.
Después del bloque de `GitPort`, agregar:

````markdown
```ts
type AgentCli = { id: string; name: string; installed: boolean; installCommand: string }
type AgentClis = { clis: AgentCli[]; failed: boolean }
type TerminalInfo = { id: string; cli: string; title: string; active: boolean }

interface TerminalPort {
  supported(): Promise<boolean>
  clis(refresh?: boolean): Promise<AgentClis>
  open(cli: string, cols: number, rows: number): Promise<TerminalInfo>
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  close(id: string): Promise<void>
  list(): Promise<TerminalInfo[]>
  onData(id: string, cb: (data: Uint8Array) => void): () => void
  onExit(id: string, cb: (code: number) => void): () => void
}
```

Desktop only. Sessions are local to the device and never go through the server or the
oplog. `cli` is an id from the desktop's catalog (`claude`, `codex`, `cursor`, `gemini`,
`opencode`) or `''` for a plain shell. For an installed CLI the desktop types its binary
and Enter; for one that is not installed it types the install command without Enter.
Errors: `terminal_failed`, `terminal_unsupported` (Windows).
````

Y en la tabla de códigos de error, si existe, sumar `terminal_failed` y `terminal_unsupported`.

- [ ] **Step 2: `shared/entities.md`**

En "Not persisted", agregar a la lista de DTOs que sirve el desktop:

```markdown
- `AgentCli` (catalog entry plus whether it is installed) and `TerminalInfo` (an open
  terminal session), served by the desktop's terminal service. Terminal input and output
  are never stored.
```

- [ ] **Step 3: Commit**

```bash
git add shared/api.md shared/entities.md
git commit -m "docs(specs): TerminalPort y DTOs de terminal en api.md y entities.md (fase 6a)"
```

---

### Tarea 5: puerto del cliente, router de eventos y fake

**Files:**
- Modify: `frontend/src/client/types.ts`
- Create: `frontend/src/client/terminalEvents.ts`
- Test: `frontend/src/client/terminalEvents.test.ts`
- Modify: `frontend/src/client/bridgeClient.ts`
- Modify: `frontend/src/client/bridgeClient.test.ts`
- Modify: `frontend/src/test/fakeClient.ts`

**Interfaces:**
- Consumes: métodos Wails de la tarea 3; eventos `terminal:data` `{id, data: base64}` y `terminal:exit` `{id, code}`.
- Produces:
  - En `types.ts`: `AgentCli`, `AgentClis`, `TerminalInfo`, `TerminalPort` (exactos del spec) y `WorkspaceClient.terminal: TerminalPort`.
  - `terminalEvents.ts`: `export type TerminalRouter = { data(id: string, bytes: Uint8Array): void; exit(id: string, code: number): void; onData(id: string, cb: (b: Uint8Array) => void): () => void; onExit(id: string, cb: (code: number) => void): () => void; forget(id: string): void }`, `export function createTerminalRouter(): TerminalRouter`, `export function decodeBase64(s: string): Uint8Array`.
  - `FakeClient.terminal` (todo `vi.fn`) y helpers `FakeClient.terminalRouter` para emitir en tests: `client.terminalRouter.data(id, bytes)` / `.exit(id, code)`.

- [ ] **Step 1: Tipos** (`types.ts`, después de `GitPort`)

```ts
/** An agent CLI from the desktop's catalog, and whether this machine has it. */
export type AgentCli = { id: string; name: string; installed: boolean; installCommand: string }
export type AgentClis = { clis: AgentCli[]; failed: boolean }
export type TerminalInfo = { id: string; cli: string; title: string; active: boolean }

/**
 * The embedded terminal. Desktop only; sessions never leave the device. `cli` is a catalog
 * id or '' for a plain shell. Output arrives as bytes so split UTF-8 sequences survive.
 */
export type TerminalPort = {
  supported(): Promise<boolean>
  clis(refresh?: boolean): Promise<AgentClis>
  open(cli: string, cols: number, rows: number): Promise<TerminalInfo>
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  close(id: string): Promise<void>
  list(): Promise<TerminalInfo[]>
  onData(id: string, cb: (data: Uint8Array) => void): () => void
  onExit(id: string, cb: (code: number) => void): () => void
}
```

Y en `WorkspaceClient`, debajo de `git: GitPort`: `terminal: TerminalPort`.

- [ ] **Step 2: Test del router que falla** (`terminalEvents.test.ts`)

```ts
import { describe, expect, it, vi } from 'vitest'
import { createTerminalRouter, decodeBase64 } from './terminalEvents'

const bytes = (s: string) => new TextEncoder().encode(s)

describe('terminal router', () => {
  it('delivers data to the subscriber of that id only', () => {
    const r = createTerminalRouter()
    const a = vi.fn()
    const b = vi.fn()
    r.onData('a', a)
    r.onData('b', b)
    r.data('a', bytes('hi'))
    expect(a).toHaveBeenCalledWith(bytes('hi'))
    expect(b).not.toHaveBeenCalled()
  })

  it('keeps output that arrives before anyone subscribes, in order', () => {
    const r = createTerminalRouter()
    r.data('a', bytes('one '))
    r.data('a', bytes('two'))
    const got: string[] = []
    r.onData('a', (d) => got.push(new TextDecoder().decode(d)))
    expect(got).toEqual(['one ', 'two'])
  })

  it('keeps an early exit too', () => {
    const r = createTerminalRouter()
    r.exit('a', 3)
    const cb = vi.fn()
    r.onExit('a', cb)
    expect(cb).toHaveBeenCalledWith(3)
  })

  it('stops delivering after unsubscribe and drops buffers on forget', () => {
    const r = createTerminalRouter()
    const cb = vi.fn()
    const off = r.onData('a', cb)
    off()
    r.data('a', bytes('late'))
    expect(cb).not.toHaveBeenCalled()
    r.forget('a')
    const again = vi.fn()
    r.onData('a', again)
    expect(again).not.toHaveBeenCalled()
  })

  it('hands bytes through untouched, even a UTF-8 sequence split in two', () => {
    const r = createTerminalRouter()
    const all = bytes('ñ')
    const got: number[] = []
    r.onData('a', (d) => got.push(...d))
    r.data('a', all.slice(0, 1))
    r.data('a', all.slice(1))
    expect(new TextDecoder().decode(new Uint8Array(got))).toBe('ñ')
  })

  it('decodes base64 to bytes', () => {
    expect([...decodeBase64('w7E=')]).toEqual([...bytes('ñ')])
  })
})
```

Run: `cd frontend && npx vitest run src/client/terminalEvents.test.ts`
Expected: FAIL (módulo inexistente).

- [ ] **Step 3: Implementar el router** (`terminalEvents.ts`)

```ts
/**
 * Routes terminal output by session id. The desktop may emit a session's first bytes (its
 * prompt) before `open()` resolves and the view subscribes, so anything for an id without
 * a subscriber is held until the first one arrives.
 */

export type TerminalRouter = {
  data(id: string, bytes: Uint8Array): void
  exit(id: string, code: number): void
  onData(id: string, cb: (bytes: Uint8Array) => void): () => void
  onExit(id: string, cb: (code: number) => void): () => void
  forget(id: string): void
}

export function createTerminalRouter(): TerminalRouter {
  const dataSubs = new Map<string, Set<(b: Uint8Array) => void>>()
  const exitSubs = new Map<string, Set<(code: number) => void>>()
  const heldData = new Map<string, Uint8Array[]>()
  const heldExit = new Map<string, number>()

  const subscribe = <T>(subs: Map<string, Set<T>>, id: string, cb: T) => {
    let set = subs.get(id)
    if (!set) subs.set(id, (set = new Set()))
    set.add(cb)
    return () => {
      set.delete(cb)
      if (set.size === 0) subs.delete(id)
    }
  }

  return {
    data(id, bytes) {
      const set = dataSubs.get(id)
      if (set) for (const cb of set) cb(bytes)
      else heldData.set(id, [...(heldData.get(id) ?? []), bytes])
    },
    exit(id, code) {
      const set = exitSubs.get(id)
      if (set) for (const cb of set) cb(code)
      else heldExit.set(id, code)
    },
    onData(id, cb) {
      const off = subscribe(dataSubs, id, cb)
      const held = heldData.get(id)
      heldData.delete(id)
      for (const b of held ?? []) cb(b)
      return off
    },
    onExit(id, cb) {
      const off = subscribe(exitSubs, id, cb)
      const held = heldExit.get(id)
      heldExit.delete(id)
      if (held !== undefined) cb(held)
      return off
    },
    forget(id) {
      heldData.delete(id)
      heldExit.delete(id)
      dataSubs.delete(id)
      exitSubs.delete(id)
    },
  }
}

export function decodeBase64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
```

Run: `cd frontend && npx vitest run src/client/terminalEvents.test.ts`
Expected: PASS.

- [ ] **Step 4: `BridgeClient.terminal`**

En `BridgeApi` sumar:

```ts
  TerminalSupported(): Promise<boolean>
  AgentCLIs(refresh: boolean): Promise<AgentClis>
  TerminalOpen(cli: string, cols: number, rows: number): Promise<TerminalInfo>
  TerminalWrite(id: string, data: string): Promise<void>
  TerminalResize(id: string, cols: number, rows: number): Promise<void>
  TerminalClose(id: string): Promise<void>
  TerminalList(): Promise<TerminalInfo[]>
```

En la clase (importar `createTerminalRouter`, `decodeBase64`, `AgentClis`, `TerminalInfo`,
`TerminalPort`):

```ts
  private readonly terminalRouter = createTerminalRouter()
  private terminalEventsOn = false

  /** One listener per event for the app's lifetime; the router fans out by session id. */
  private listenTerminal() {
    if (this.terminalEventsOn || !window.wails) return
    this.terminalEventsOn = true
    window.wails.Events.On('terminal:data', (event) => {
      const frame = payloadOf<{ id: string; data: string }>(event)
      if (frame) this.terminalRouter.data(frame.id, decodeBase64(frame.data))
    })
    window.wails.Events.On('terminal:exit', (event) => {
      const frame = payloadOf<{ id: string; code: number }>(event)
      if (frame) this.terminalRouter.exit(frame.id, frame.code)
    })
  }

  readonly terminal: TerminalPort = {
    supported: () => viaBridge(this.api.TerminalSupported()),
    clis: (refresh = false) => viaBridge(this.api.AgentCLIs(refresh)),
    open: (cli, cols, rows) => {
      this.listenTerminal()
      return viaBridge(this.api.TerminalOpen(cli, cols, rows))
    },
    write: (id, data) => void this.api.TerminalWrite(id, data).catch(() => {}),
    resize: (id, cols, rows) => void this.api.TerminalResize(id, cols, rows).catch(() => {}),
    close: async (id) => {
      await viaBridge(this.api.TerminalClose(id))
      this.terminalRouter.forget(id)
    },
    list: () => viaBridge(this.api.TerminalList()),
    onData: (id, cb) => this.terminalRouter.onData(id, cb),
    onExit: (id, cb) => this.terminalRouter.onExit(id, cb),
  }
```

`listenTerminal()` se llama también en el constructor si `window.wails` existe, para no
perder eventos de una sesión abierta antes de la primera llamada a `open`:

```ts
  constructor() {
    if (!window.teamup) throw new ApiError('internal', 'the desktop bridge is not available')
    this.api = window.teamup
    this.listenTerminal()
  }
```

- [ ] **Step 5: Test del `BridgeClient`** (agregar a `bridgeClient.test.ts`)

```ts
import { BridgeClient } from './bridgeClient'

describe('BridgeClient.terminal', () => {
  it('decodes terminal:data by id and passes open through', async () => {
    const listeners: Record<string, (e: { data: unknown }) => void> = {}
    const api = {
      TerminalOpen: vi.fn(async () => ({ id: 't1', cli: 'claude', title: 'Claude Code', active: false })),
      TerminalWrite: vi.fn(async () => {}),
    }
    Object.assign(window, {
      teamup: api,
      wails: { Events: { On: (name: string, cb: (e: { data: unknown }) => void) => ((listeners[name] = cb), () => {}) } },
    })
    const client = new BridgeClient()
    // Output before open resolves is held for the view.
    listeners['terminal:data']({ data: { id: 't1', data: btoa('prompt$ ') } })
    const info = await client.terminal.open('claude', 80, 24)
    expect(api.TerminalOpen).toHaveBeenCalledWith('claude', 80, 24)
    const got: string[] = []
    client.terminal.onData(info.id, (b) => got.push(new TextDecoder().decode(b)))
    listeners['terminal:data']({ data: { id: 't2', data: btoa('other') } })
    expect(got).toEqual(['prompt$ '])
    const exit = vi.fn()
    client.terminal.onExit('t1', exit)
    listeners['terminal:exit']({ data: { id: 't1', code: 0 } })
    expect(exit).toHaveBeenCalledWith(0)
    client.terminal.write('t1', 'ls\r')
    expect(api.TerminalWrite).toHaveBeenCalledWith('t1', 'ls\r')
    delete (window as { teamup?: unknown }).teamup
    delete (window as { wails?: unknown }).wails
  })
})
```

(Sumar `vi` al import de `vitest` del archivo.)

- [ ] **Step 6: `FakeClient.terminal`** (`fakeClient.ts`)

```ts
  terminalRouter = createTerminalRouter()
  terminalClis: AgentClis = {
    failed: false,
    clis: [
      { id: 'claude', name: 'Claude Code', installed: true, installCommand: 'curl -fsSL https://claude.ai/install.sh | bash' },
      { id: 'codex', name: 'Codex', installed: false, installCommand: 'npm install -g @openai/codex' },
    ],
  }
  private terminalSeq = 0
  terminal = {
    supported: vi.fn(async () => true),
    clis: vi.fn(async (_refresh?: boolean) => this.terminalClis),
    open: vi.fn(async (cli: string): Promise<TerminalInfo> => {
      const name = this.terminalClis.clis.find((c) => c.id === cli)?.name
      return { id: `term-${(this.terminalSeq += 1)}`, cli, title: name ?? 'Shell', active: false }
    }),
    write: vi.fn((_id: string, _data: string) => {}),
    resize: vi.fn((_id: string, _cols: number, _rows: number) => {}),
    close: vi.fn(async (_id: string) => {}),
    list: vi.fn(async (): Promise<TerminalInfo[]> => []),
    onData: (id: string, cb: (b: Uint8Array) => void) => this.terminalRouter.onData(id, cb),
    onExit: (id: string, cb: (code: number) => void) => this.terminalRouter.onExit(id, cb),
  }
```

Imports: `createTerminalRouter` de `'../client/terminalEvents'`, `AgentClis` y `TerminalInfo`
de `'../client/types'`.

- [ ] **Step 7: Correr todo el frontend**

Run: `cd frontend && npx tsc -b && npx vitest run`
Expected: PASS (los tests existentes siguen verdes; `FakeClient` cumple `WorkspaceClient`).

- [ ] **Step 8: Commit**

```bash
git add frontend/src/client frontend/src/test/fakeClient.ts
git commit -m "feat(frontend): TerminalPort en el cliente, router de eventos y fake (fase 6a)"
```

---

### Tarea 6: store de la terminal y menú de CLIs

**Files:**
- Create: `frontend/src/lib/terminalPref.ts`
- Create: `frontend/src/store/terminal.ts`
- Test: `frontend/src/store/terminal.test.ts`
- Create: `frontend/src/components/CliMenu.tsx`
- Test: `frontend/src/components/CliMenu.test.tsx`

**Interfaces:**
- Consumes: `client.terminal` (tarea 5), `AgentClis`, `TerminalInfo`.
- Produces (`store/terminal.ts`):
  - `export type TerminalTab = TerminalInfo & { exited: number | null }`
  - `export type PanelMode = 'open' | 'collapsed' | 'maximized'`
  - `export type TerminalState = { tabs: TerminalTab[]; activeId: string | null; mode: PanelMode; height: number; error: { message: string; cli: string } | null }`
  - `export function useTerminal<T>(select: (s: TerminalState) => T): T`
  - `export const terminal = { openTab(cli: string, cols?: number, rows?: number): Promise<void>; closeTab(id: string): Promise<void>; select(id: string): void; markExited(id: string, code: number): void; setMode(mode: PanelMode): void; toggle(): void; setHeight(px: number): void; dismissError(): void; retry(): Promise<void>; getState(): TerminalState }`
  - `export function resetTerminalStore(): void` (solo tests)
  - `CliMenu` props: `{ onPick(cli: string): void; onClose(): void }`

- [ ] **Step 1: Preferencia de altura** (`lib/terminalPref.ts`, mismo patrón que `panelPref.ts`)

```ts
/** Height of the terminal panel. Per-device convenience in localStorage; a blocked or
 * cleared store falls back to the default and never breaks the app. */

const KEY = 'teamup.terminalHeight'
export const DEFAULT_TERMINAL_HEIGHT = 280
export const MIN_TERMINAL_HEIGHT = 120

export function loadTerminalHeight(): number {
  try {
    const n = Number(localStorage.getItem(KEY))
    return Number.isFinite(n) && n >= MIN_TERMINAL_HEIGHT ? n : DEFAULT_TERMINAL_HEIGHT
  } catch {
    return DEFAULT_TERMINAL_HEIGHT
  }
}

export function saveTerminalHeight(px: number): void {
  try {
    localStorage.setItem(KEY, String(Math.round(px)))
  } catch {
    // Not persisted; the height still holds for this session.
  }
}
```

- [ ] **Step 2: Tests del store que fallan** (`store/terminal.test.ts`)

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clientMockFactory, installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', clientMockFactory)

let client: FakeClient
let mod: typeof import('./terminal')

beforeEach(async () => {
  client = installFakeClient()
  mod = await import('./terminal')
  mod.resetTerminalStore()
  localStorage.clear()
})

describe('terminal store', () => {
  it('starts collapsed with no tabs', () => {
    expect(mod.terminal.getState()).toMatchObject({ tabs: [], activeId: null, mode: 'collapsed', error: null })
  })

  it('opening a tab adds it, selects it and opens the panel', async () => {
    await mod.terminal.openTab('claude', 100, 30)
    expect(client.terminal.open).toHaveBeenCalledWith('claude', 100, 30)
    const s = mod.terminal.getState()
    expect(s.tabs).toHaveLength(1)
    expect(s.tabs[0]).toMatchObject({ cli: 'claude', title: 'Claude Code', exited: null })
    expect(s.activeId).toBe(s.tabs[0].id)
    expect(s.mode).toBe('open')
  })

  it('a failed open adds no tab and keeps the error for retry', async () => {
    client.terminal.open.mockRejectedValueOnce(new Error('pty failed'))
    await mod.terminal.openTab('claude')
    expect(mod.terminal.getState().tabs).toHaveLength(0)
    expect(mod.terminal.getState().error).toEqual({ message: 'pty failed', cli: 'claude' })
    await mod.terminal.retry()
    expect(mod.terminal.getState().tabs).toHaveLength(1)
    expect(mod.terminal.getState().error).toBeNull()
  })

  it('closing the active tab selects its neighbour and calls close', async () => {
    await mod.terminal.openTab('')
    await mod.terminal.openTab('claude')
    const [first, second] = mod.terminal.getState().tabs
    await mod.terminal.closeTab(second.id)
    expect(client.terminal.close).toHaveBeenCalledWith(second.id)
    expect(mod.terminal.getState().activeId).toBe(first.id)
  })

  it('marks an exited tab without removing it', async () => {
    await mod.terminal.openTab('')
    const id = mod.terminal.getState().tabs[0].id
    mod.terminal.markExited(id, 0)
    expect(mod.terminal.getState().tabs[0].exited).toBe(0)
  })

  it('toggle shows and hides; maximized toggles back to collapsed', () => {
    mod.terminal.toggle()
    expect(mod.terminal.getState().mode).toBe('open')
    mod.terminal.setMode('maximized')
    mod.terminal.toggle()
    expect(mod.terminal.getState().mode).toBe('collapsed')
  })

  it('remembers the height and clamps it', () => {
    mod.terminal.setHeight(50)
    expect(mod.terminal.getState().height).toBe(120)
    mod.terminal.setHeight(333)
    expect(localStorage.getItem('teamup.terminalHeight')).toBe('333')
  })
})
```

Run: `cd frontend && npx vitest run src/store/terminal.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar el store** (`store/terminal.ts`)

```ts
/**
 * Terminal panel state: tabs, the active one, the panel mode and height. It lives outside
 * WorkspaceProvider on purpose: terminal traffic must never re-render the workspace. The
 * terminal's output does not come through here at all; it goes from the client straight
 * to xterm.
 */
import { useSyncExternalStore } from 'react'
import { client } from '../client'
import type { TerminalInfo } from '../client/types'
import { loadTerminalHeight, MIN_TERMINAL_HEIGHT, saveTerminalHeight } from '../lib/terminalPref'

export type TerminalTab = TerminalInfo & { exited: number | null }
export type PanelMode = 'open' | 'collapsed' | 'maximized'
export type TerminalState = {
  tabs: TerminalTab[]
  activeId: string | null
  mode: PanelMode
  height: number
  error: { message: string; cli: string } | null
}

const initial = (): TerminalState => ({ tabs: [], activeId: null, mode: 'collapsed', height: loadTerminalHeight(), error: null })

let state: TerminalState = initial()
const listeners = new Set<() => void>()

function set(next: Partial<TerminalState>) {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useTerminal<T>(select: (s: TerminalState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

export function resetTerminalStore() {
  state = initial()
  for (const l of listeners) l()
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Could not start the terminal')

export const terminal = {
  getState: () => state,

  async openTab(cli: string, cols = 80, rows = 24) {
    try {
      const info = await client.terminal.open(cli, cols, rows)
      set({ tabs: [...state.tabs, { ...info, exited: null }], activeId: info.id, error: null, mode: state.mode === 'maximized' ? 'maximized' : 'open' })
    } catch (err) {
      set({ error: { message: messageOf(err), cli }, mode: state.mode === 'collapsed' ? 'open' : state.mode })
    }
  },

  async retry() {
    const err = state.error
    if (err) await terminal.openTab(err.cli)
  },

  dismissError() {
    set({ error: null })
  },

  async closeTab(id: string) {
    const index = state.tabs.findIndex((t) => t.id === id)
    if (index < 0) return
    const tabs = state.tabs.filter((t) => t.id !== id)
    const activeId = state.activeId === id ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? null) : state.activeId
    set({ tabs, activeId })
    await client.terminal.close(id).catch(() => {})
  },

  select(id: string) {
    set({ activeId: id })
  },

  markExited(id: string, code: number) {
    set({ tabs: state.tabs.map((t) => (t.id === id ? { ...t, exited: code, active: false } : t)) })
  },

  setMode(mode: PanelMode) {
    set({ mode })
  },

  toggle() {
    set({ mode: state.mode === 'collapsed' ? 'open' : 'collapsed' })
  },

  setHeight(px: number) {
    const max = Math.max(MIN_TERMINAL_HEIGHT, Math.floor(window.innerHeight * 0.8))
    const height = Math.min(max, Math.max(MIN_TERMINAL_HEIGHT, px))
    saveTerminalHeight(height)
    set({ height })
  },
}
```

Run: `cd frontend && npx vitest run src/store/terminal.test.ts`
Expected: PASS.

- [ ] **Step 4: Tests del menú que fallan** (`components/CliMenu.test.tsx`)

```tsx
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clientMockFactory, installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', clientMockFactory)

let client: FakeClient
beforeEach(() => {
  client = installFakeClient()
})

async function renderMenu() {
  const { CliMenu } = await import('./CliMenu')
  const onPick = vi.fn()
  const onClose = vi.fn()
  render(<CliMenu onPick={onPick} onClose={onClose} />)
  await screen.findByRole('menuitem', { name: /Shell/ })
  return { onPick, onClose }
}

describe('CliMenu', () => {
  it('lists installed CLIs, then Shell, then the ones not installed', async () => {
    await renderMenu()
    const items = screen.getAllByRole('menuitem').map((el) => el.textContent)
    expect(items[0]).toContain('Claude Code')
    expect(items[1]).toContain('Shell')
    expect(items[2]).toContain('Codex')
    expect(items[2]).toContain('Not installed · opens the install command')
    expect(items[3]).toContain('Detect again')
  })

  it('picks a CLI, a plain shell or a missing CLI by id', async () => {
    const { onPick } = await renderMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /Codex/ }))
    expect(onPick).toHaveBeenCalledWith('codex')
    fireEvent.click(screen.getByRole('menuitem', { name: /Shell/ }))
    expect(onPick).toHaveBeenCalledWith('')
  })

  it('warns when detection failed and detects again on demand', async () => {
    client.terminalClis = { failed: true, clis: client.terminalClis.clis.map((c) => ({ ...c, installed: false })) }
    await renderMenu()
    expect(screen.getByText('Could not detect agent CLIs')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: /Detect again/ }))
    await waitFor(() => expect(client.terminal.clis).toHaveBeenLastCalledWith(true))
  })

  it('closes on Escape', async () => {
    const { onClose } = await renderMenu()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })
})
```

Run: `cd frontend && npx vitest run src/components/CliMenu.test.tsx`
Expected: FAIL.

- [ ] **Step 5: Implementar `CliMenu.tsx`**

```tsx
import { useEffect, useState, type KeyboardEvent } from 'react'
import { client } from '../client'
import type { AgentClis } from '../client/types'

/** The terminal panel's [+] menu: installed agent CLIs, a plain shell, then the known CLIs
 * that are not installed (picking one types its install command, never runs it). */
export function CliMenu({ onPick, onClose }: { onPick: (cli: string) => void; onClose: () => void }) {
  const [result, setResult] = useState<AgentClis | null>(null)

  const load = (refresh: boolean) => {
    void client.terminal.clis(refresh).then(setResult, () => setResult({ clis: [], failed: true }))
  }
  useEffect(() => load(false), [])

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    }
  }

  if (!result) return <div className="cli-menu" role="menu" aria-label="New terminal" aria-busy onKeyDown={onKeyDown} />
  const installed = result.clis.filter((c) => c.installed)
  const missing = result.clis.filter((c) => !c.installed)

  return (
    <div className="cli-menu" role="menu" aria-label="New terminal" onKeyDown={onKeyDown}>
      {result.failed && <p className="cli-menu-warn">Could not detect agent CLIs</p>}
      {installed.map((c) => (
        <button key={c.id} type="button" role="menuitem" onClick={() => onPick(c.id)}>
          {c.name}
        </button>
      ))}
      <button type="button" role="menuitem" onClick={() => onPick('')}>
        Shell
      </button>
      {missing.map((c) => (
        <button key={c.id} type="button" role="menuitem" className="cli-missing" onClick={() => onPick(c.id)}>
          {c.name}
          <span className="mute">Not installed · opens the install command</span>
        </button>
      ))}
      <button type="button" role="menuitem" className="cli-refresh" onClick={() => load(true)}>
        Detect again
      </button>
    </div>
  )
}
```

Run: `cd frontend && npx vitest run src/components/CliMenu.test.tsx src/store/terminal.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/lib/terminalPref.ts frontend/src/store/terminal.ts frontend/src/store/terminal.test.ts frontend/src/components/CliMenu.tsx frontend/src/components/CliMenu.test.tsx
git commit -m "feat(frontend): store de la terminal y menú de CLIs detectadas (fase 6a)"
```

---

### Tarea 7: panel de terminal con xterm en el layout

**Files:**
- Modify: `frontend/package.json` (`npm install @xterm/xterm @xterm/addon-fit @xterm/addon-web-links`)
- Create: `frontend/src/components/TerminalView.tsx`
- Create: `frontend/src/components/TerminalPanel.tsx`
- Test: `frontend/src/components/TerminalPanel.test.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/index.css`
- Test: `frontend/src/layout.test.tsx` (sumar el caso de no re-render)

**Interfaces:**
- Consumes: `terminal`, `useTerminal`, `TerminalTab` (tarea 6), `CliMenu` (tarea 6), `client.terminal` (tarea 5), `Dialog` (`components/Dialog.tsx`: props `label`, `onClose`, `children`).
- Produces: `TerminalPanel` (sin props), `TerminalView` props `{ tab: TerminalTab; visible: boolean }`.

- [ ] **Step 1: Instalar dependencias**

Run: `cd frontend && npm install @xterm/xterm @xterm/addon-fit @xterm/addon-web-links`
Expected: se agregan a `dependencies` en `package.json`.

- [ ] **Step 2: `TerminalView.tsx`**

```tsx
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useRef } from 'react'
import { client } from '../client'
import { terminal, type TerminalTab } from '../store/terminal'

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** One xterm per tab. It stays mounted while hidden so the scrollback survives tab
 * switches. Output goes from the client straight into xterm, never through React state. */
export function TerminalView({ tab, visible }: { tab: TerminalTab; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const termRef = useRef<Terminal | null>(null)

  useEffect(() => {
    const el = host.current
    if (!el) return
    const term = new Terminal({
      scrollback: 10_000,
      fontFamily: css('--mono') || 'ui-monospace, monospace',
      fontSize: 13,
      cursorBlink: true,
      allowProposedApi: false,
      theme: { background: css('--bg-1'), foreground: css('--text'), cursor: css('--brass'), selectionBackground: css('--line-2') },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon())
    // Ctrl+` belongs to the panel, not to the program in the terminal.
    term.attachCustomKeyEventHandler((e) => !(e.ctrlKey && e.key === '`'))
    term.open(el)
    termRef.current = term
    fitRef.current = fit

    const offData = client.terminal.onData(tab.id, (bytes) => term.write(bytes))
    const offExit = client.terminal.onExit(tab.id, (code) => {
      term.write(`\r\n[process exited · code ${code}]\r\n`)
      terminal.markExited(tab.id, code)
    })
    const input = term.onData((data) => client.terminal.write(tab.id, data))
    const resize = term.onResize(({ cols, rows }) => client.terminal.resize(tab.id, cols, rows))
    const observer = new ResizeObserver(() => {
      if (el.offsetParent !== null) fit.fit()
    })
    observer.observe(el)

    return () => {
      observer.disconnect()
      input.dispose()
      resize.dispose()
      offData()
      offExit()
      term.dispose()
    }
  }, [tab.id])

  useEffect(() => {
    if (!visible) return
    fitRef.current?.fit()
    termRef.current?.focus()
  }, [visible])

  return <div ref={host} className="terminal-view" hidden={!visible} data-testid={`terminal-${tab.id}`} />
}
```

- [ ] **Step 3: Tests del panel que fallan** (`components/TerminalPanel.test.tsx`)

`TerminalView` usa canvas y `ResizeObserver`, que jsdom no tiene: se reemplaza por un doble.

```tsx
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clientMockFactory, installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', clientMockFactory)
vi.mock('./TerminalView', () => ({
  TerminalView: ({ tab, visible }: { tab: { id: string }; visible: boolean }) => (
    <div data-testid={`terminal-${tab.id}`} hidden={!visible} />
  ),
}))

let client: FakeClient
beforeEach(async () => {
  client = installFakeClient()
  const { resetTerminalStore } = await import('../store/terminal')
  resetTerminalStore()
})

async function renderPanel() {
  const { TerminalPanel } = await import('./TerminalPanel')
  const store = await import('../store/terminal')
  render(<TerminalPanel />)
  await screen.findByRole('button', { name: 'New terminal' })
  return store
}

describe('TerminalPanel', () => {
  it('starts collapsed; Ctrl+` opens and hides it', async () => {
    const { terminal } = await renderPanel()
    expect(terminal.getState().mode).toBe('collapsed')
    act(() => void fireEvent.keyDown(window, { key: '`', ctrlKey: true }))
    expect(terminal.getState().mode).toBe('open')
    act(() => void fireEvent.keyDown(window, { key: '`', ctrlKey: true }))
    expect(terminal.getState().mode).toBe('collapsed')
  })

  it('opens a tab from the menu and shows its view', async () => {
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Claude Code/ }))
    const tab = await screen.findByRole('tab', { name: /Claude Code/ })
    expect(tab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('terminal-term-1')).toBeVisible()
  })

  it('asks before closing a tab that is running something', async () => {
    const { terminal } = await renderPanel()
    await act(() => terminal.openTab('claude'))
    client.terminal.list.mockResolvedValue([{ id: 'term-1', cli: 'claude', title: 'Claude Code', active: true }])
    fireEvent.click(screen.getByRole('button', { name: 'Close Claude Code' }))
    expect(await screen.findByRole('dialog', { name: 'Close terminal' })).toBeInTheDocument()
    expect(client.terminal.close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await vi.waitFor(() => expect(client.terminal.close).toHaveBeenCalledWith('term-1'))
  })

  it('closes an idle tab right away', async () => {
    const { terminal } = await renderPanel()
    await act(() => terminal.openTab(''))
    fireEvent.click(screen.getByRole('button', { name: 'Close Shell' }))
    await vi.waitFor(() => expect(client.terminal.close).toHaveBeenCalledWith('term-1'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('marks an exited tab', async () => {
    const { terminal } = await renderPanel()
    await act(() => terminal.openTab(''))
    act(() => terminal.markExited('term-1', 0))
    expect(screen.getByRole('tab', { name: /Shell/ })).toHaveAttribute('data-exited', 'true')
  })

  it('maximizes, restores and collapses', async () => {
    const { terminal } = await renderPanel()
    act(() => terminal.setMode('open'))
    fireEvent.click(screen.getByRole('button', { name: 'Maximize terminal' }))
    expect(terminal.getState().mode).toBe('maximized')
    fireEvent.click(screen.getByRole('button', { name: 'Restore terminal' }))
    expect(terminal.getState().mode).toBe('open')
    fireEvent.click(screen.getByRole('button', { name: 'Hide terminal' }))
    expect(terminal.getState().mode).toBe('collapsed')
  })

  it('shows an error banner with Retry when opening fails', async () => {
    await renderPanel()
    client.terminal.open.mockRejectedValueOnce(new Error('could not start the terminal'))
    fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Shell/ }))
    expect(await screen.findByText('could not start the terminal')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('tab', { name: /Shell/ })).toBeInTheDocument()
  })

  it('explains that Windows is not supported yet', async () => {
    client.terminal.supported.mockResolvedValue(false)
    const { TerminalPanel } = await import('./TerminalPanel')
    render(<TerminalPanel />)
    expect(await screen.findByText('The terminal is not available on Windows yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New terminal' })).toBeNull()
  })
})
```

Run: `cd frontend && npx vitest run src/components/TerminalPanel.test.tsx`
Expected: FAIL.

- [ ] **Step 4: Implementar `TerminalPanel.tsx`**

```tsx
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { client } from '../client'
import { terminal, useTerminal, type TerminalTab } from '../store/terminal'
import { CliMenu } from './CliMenu'
import { Dialog } from './Dialog'
import { TerminalView } from './TerminalView'

/** The terminal panel under the main view: tabs, [+] menu, maximize and collapse, a
 * draggable height, and Ctrl+` to show or hide it. */
export function TerminalPanel() {
  const tabs = useTerminal((s) => s.tabs)
  const activeId = useTerminal((s) => s.activeId)
  const mode = useTerminal((s) => s.mode)
  const height = useTerminal((s) => s.height)
  const error = useTerminal((s) => s.error)
  const [supported, setSupported] = useState<boolean | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirm, setConfirm] = useState<TerminalTab | null>(null)
  const panel = useRef<HTMLElement>(null)

  useEffect(() => {
    void client.terminal.supported().then(setSupported, () => setSupported(false))
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === '`') {
        e.preventDefault()
        terminal.toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const requestClose = async (tab: TerminalTab) => {
    const running = tab.exited === null && (await client.terminal.list().catch(() => [])).some((t) => t.id === tab.id && t.active)
    if (running) setConfirm(tab)
    else await terminal.closeTab(tab.id)
  }

  const startResize = (e: ReactPointerEvent) => {
    const startY = e.clientY
    const startHeight = height
    const move = (ev: PointerEvent) => terminal.setHeight(startHeight + (startY - ev.clientY))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  if (supported === null) return null
  const collapsed = mode === 'collapsed'

  return (
    <section
      ref={panel}
      className={`terminal-panel terminal-${mode}`}
      style={mode === 'open' ? { height } : undefined}
      aria-label="Terminal"
    >
      {mode === 'open' && <div className="terminal-resize" role="separator" aria-orientation="horizontal" onPointerDown={startResize} />}
      <div className="terminal-bar">
        <div className="terminal-tabs" role="tablist">
          {tabs.map((tab) => (
            <div key={tab.id} className="terminal-tab-wrap">
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === activeId}
                data-exited={tab.exited !== null}
                className={tab.id === activeId ? 'terminal-tab on' : 'terminal-tab'}
                onClick={() => {
                  terminal.select(tab.id)
                  if (collapsed) terminal.setMode('open')
                }}
              >
                {tab.title}
              </button>
              <button type="button" className="terminal-tab-close" aria-label={`Close ${tab.title}`} onClick={() => void requestClose(tab)}>
                ×
              </button>
            </div>
          ))}
          {supported && (
            <div className="terminal-new">
              <button type="button" className="icon-btn" aria-label="New terminal" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
                +
              </button>
              {menuOpen && (
                <CliMenu
                  onClose={() => setMenuOpen(false)}
                  onPick={(cli) => {
                    setMenuOpen(false)
                    void terminal.openTab(cli)
                  }}
                />
              )}
            </div>
          )}
        </div>
        <div className="terminal-actions">
          {mode === 'maximized' ? (
            <button type="button" className="icon-btn" aria-label="Restore terminal" onClick={() => terminal.setMode('open')}>
              ⤡
            </button>
          ) : (
            <button type="button" className="icon-btn" aria-label="Maximize terminal" onClick={() => terminal.setMode('maximized')}>
              ⤢
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label={collapsed ? 'Show terminal' : 'Hide terminal'}
            onClick={() => terminal.setMode(collapsed ? 'open' : 'collapsed')}
          >
            {collapsed ? '▴' : '▾'}
          </button>
        </div>
      </div>
      {!supported && <p className="terminal-empty">The terminal is not available on Windows yet</p>}
      {error && !collapsed && (
        <div className="terminal-error" role="alert">
          <span>{error.message}</span>
          <button type="button" onClick={() => void terminal.retry()}>
            Retry
          </button>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => terminal.dismissError()}>
            ×
          </button>
        </div>
      )}
      <div className="terminal-body" hidden={collapsed}>
        {tabs.map((tab) => (
          <TerminalView key={tab.id} tab={tab} visible={!collapsed && tab.id === activeId} />
        ))}
      </div>
      {confirm && (
        <Dialog label="Close terminal" onClose={() => setConfirm(null)}>
          <p>{confirm.title} is still running. Close it anyway?</p>
          <div className="modal-actions">
            <button type="button" onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => {
                const id = confirm.id
                setConfirm(null)
                void terminal.closeTab(id)
              }}
            >
              Close
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
```

Nota: el texto de Windows se muestra aunque el panel esté plegado, para que se vea en la
barra sin tener que desplegarlo. Revisar cómo nombran las otras vistas las clases de
botones de modal (`modal-actions`, `danger`) en `GroupDialogs.tsx` y usar las mismas.

- [ ] **Step 5: Correr los tests del panel**

Run: `cd frontend && npx vitest run src/components/TerminalPanel.test.tsx`
Expected: PASS.

- [ ] **Step 6: Montar el panel en `App.tsx`**

```tsx
import { TerminalPanel } from './components/TerminalPanel'
import { useTerminal } from './store/terminal'
// ...
const MemoTerminalPanel = memo(TerminalPanel)
// ...dentro de App():
  const terminalMode = useTerminal((s) => s.mode)
  const maximized = terminalMode === 'maximized'
// ...reemplazar el bloque de .body:
      <div className={panelOpen && !maximized ? 'body' : 'body no-panel'}>
        <MemoSidebar />
        <div className={maximized ? 'work terminal-maximized' : 'work'}>
          <main className="main" data-scroll-root hidden={maximized}>
            {view === 'overview' && <MemoOverview />}
            {view === 'tasks' && <MemoTasks />}
            {view === 'project' && <MemoProject />}
            {view === 'team' && <MemoTeam />}
            {view === 'activity' && <MemoActivity />}
          </main>
          <MemoTerminalPanel />
        </div>
        {panelOpen && !maximized && <MemoContextPanel />}
      </div>
```

- [ ] **Step 7: CSS** (`index.css`, después de `.main`)

```css
.work {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.work > .main {
  flex: 1;
}

.terminal-panel {
  display: flex;
  flex-direction: column;
  position: relative;
  min-height: 0;
  border-top: 1px solid var(--line);
  background: var(--bg-1);
}

.terminal-panel.terminal-maximized {
  flex: 1;
}

.terminal-resize {
  position: absolute;
  inset: -3px 0 auto 0;
  height: 6px;
  cursor: row-resize;
  z-index: 1;
}

.terminal-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 32px;
  padding: 0 8px;
  background: var(--bg-2);
}

.terminal-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
}

.terminal-tab-wrap {
  display: flex;
  align-items: center;
}

.terminal-tab {
  padding: 4px 8px;
  color: var(--text-2);
  font-family: var(--mono);
  font-size: 12px;
  white-space: nowrap;
}

.terminal-tab.on {
  color: var(--text);
  box-shadow: inset 0 -2px 0 var(--brass);
}

.terminal-tab[data-exited='true'] {
  color: var(--text-3);
  text-decoration: line-through;
}

.terminal-tab-close {
  padding: 0 6px;
  color: var(--text-3);
}

.terminal-new {
  position: relative;
}

.terminal-actions {
  display: flex;
  gap: 4px;
}

.terminal-body {
  flex: 1;
  min-height: 0;
  padding: 4px 8px;
}

.terminal-view {
  height: 100%;
}

.terminal-empty,
.terminal-error {
  margin: 0;
  padding: 8px 12px;
  color: var(--text-2);
}

.terminal-error {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--danger);
}

.cli-menu {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 0;
  z-index: 20;
  display: grid;
  min-width: 260px;
  padding: 4px;
  border: 1px solid var(--line-2);
  border-radius: 6px;
  background: var(--bg-2);
}

.cli-menu > button {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 8px;
  text-align: left;
  color: var(--text);
}

.cli-menu > button:hover,
.cli-menu > button:focus-visible {
  background: var(--bg-3);
}

.cli-menu .cli-missing {
  color: var(--text-3);
}

.cli-menu .cli-refresh {
  border-top: 1px solid var(--line);
  color: var(--text-2);
}

.cli-menu-warn {
  margin: 0;
  padding: 6px 8px;
  color: var(--danger);
}
```

Nota: el menú se abre hacia arriba (`bottom: 100%`) porque el panel está al pie de la
ventana; si el panel está plegado, igual queda visible sobre la barra.

- [ ] **Step 8: Test de aislamiento de renders** (sumar a `layout.test.tsx`)

Seguir el patrón de sondas que ya usa `store/workspace.test.tsx` (función contadora que
llama al componente). Arrancar el workspace con `bootWorkspace`, montar `App`, abrir una
pestaña con `terminal.openTab('')`, contar renders de `Sidebar` y `Overview`, emitir 50
fragmentos con `client.terminalRouter.data('term-1', bytes)`, y verificar que los contadores
no cambiaron:

```tsx
it('terminal output does not re-render the workspace', async () => {
  // Boot as the other layout tests do; then:
  const { terminal } = await import('./store/terminal')
  await act(() => terminal.openTab(''))
  const before = { sidebar: sidebarRenders, overview: overviewRenders }
  act(() => {
    for (let i = 0; i < 50; i++) client.terminalRouter.data('term-1', new TextEncoder().encode(`line ${i}\r\n`))
  })
  expect({ sidebar: sidebarRenders, overview: overviewRenders }).toEqual(before)
})
```

Mockear `./components/TerminalView` como en el Step 3, pero con un doble que sí se suscriba
a `client.terminal.onData` (para que la salida tenga un consumidor real):

```tsx
vi.mock('./components/TerminalView', async () => {
  const { useEffect } = await import('react')
  const { client } = await import('./client')
  return {
    TerminalView: ({ tab }: { tab: { id: string } }) => {
      useEffect(() => client.terminal.onData(tab.id, () => {}), [tab.id])
      return null
    },
  }
})
```

- [ ] **Step 9: Correr todo**

Run: `cd frontend && npx tsc -b && npx vitest run && npm run lint`
Expected: PASS y lint sin errores.

- [ ] **Step 10: Commit**

```bash
git add frontend/package.json frontend/package-lock.json frontend/src/components/TerminalView.tsx frontend/src/components/TerminalPanel.tsx frontend/src/components/TerminalPanel.test.tsx frontend/src/App.tsx frontend/src/index.css frontend/src/layout.test.tsx
git commit -m "feat(frontend): panel de terminal con pestañas y xterm (fase 6a)"
```

---

### Tarea 8: accesos a la terminal (sidebar y paleta)

**Files:**
- Modify: `frontend/src/components/Sidebar.tsx`
- Modify: `frontend/src/components/Palette.tsx`
- Test: `frontend/src/components/Palette.test.tsx`
- Test: `frontend/src/layout.test.tsx` o un test nuevo `frontend/src/components/Sidebar.test.tsx`

**Interfaces:**
- Consumes: `terminal.toggle()`, `terminal.openTab(cli)`, `client.terminal.clis()`, `client.terminal.supported()`.

- [ ] **Step 1: Tests que fallan**

En `Palette.test.tsx`, siguiendo cómo ese archivo ya monta la paleta:

```tsx
it('offers a new terminal for each installed CLI and a shell', async () => {
  // mount the palette as the other tests in this file do
  expect(await screen.findByText('New terminal: Claude Code')).toBeInTheDocument()
  expect(screen.getByText('New terminal: Shell')).toBeInTheDocument()
  expect(screen.queryByText('New terminal: Codex')).toBeNull() // not installed
  fireEvent.click(screen.getByText('New terminal: Claude Code'))
  const { terminal } = await import('../store/terminal')
  await vi.waitFor(() => expect(terminal.getState().tabs[0]?.cli).toBe('claude'))
})
```

En `Sidebar.test.tsx` (nuevo; montar con `bootWorkspace` como `Team.test.tsx`):

```tsx
it('the Terminal button toggles the terminal panel', async () => {
  // boot and render <Sidebar /> as other view tests do
  const { terminal } = await import('../store/terminal')
  fireEvent.click(screen.getByRole('button', { name: 'Terminal' }))
  expect(terminal.getState().mode).toBe('open')
})
```

Run: `cd frontend && npx vitest run src/components/Palette.test.tsx src/components/Sidebar.test.tsx`
Expected: FAIL.

- [ ] **Step 2: Paleta**

La paleta arma su índice una sola vez al abrir y la detección es asíncrona. Agregar los
comandos de terminal con un estado aparte y concatenarlos al índice:

```tsx
import { client } from '../client'
import { terminal } from '../store/terminal'
// ...dentro de Palette():
  const [terminalCommands, setTerminalCommands] = useState<Command[]>([])
  useEffect(() => {
    let live = true
    void (async () => {
      if (!(await client.terminal.supported().catch(() => false))) return
      const { clis } = await client.terminal.clis().catch(() => ({ clis: [] }))
      const make = (id: string, label: string, cli: string): Command => ({
        id, label, group: 'Terminal', haystack: label.toLowerCase(),
        run: () => void terminal.openTab(cli),
      })
      const commands = [
        ...clis.filter((c) => c.installed).map((c) => make(`terminal-${c.id}`, `New terminal: ${c.name}`, c.id)),
        make('terminal-shell', 'New terminal: Shell', ''),
      ]
      if (live) setTerminalCommands(commands)
    })()
    return () => {
      live = false
    }
  }, [])
// ...y en `results`:
  const results = useMemo(() => {
    const all = [...index.slice(0, ACTIONS), ...terminalCommands, ...index.slice(ACTIONS)]
    const q = debounced.trim().toLowerCase()
    return q ? all.filter((c) => c.haystack.includes(q)) : all
  }, [index, terminalCommands, debounced])
```

Donde `ACTIONS` es la cantidad de comandos del grupo `Actions` (calcularla con
`index.findIndex((c) => c.group !== 'Actions')`), para que el grupo "Terminal" quede después
de "Actions" y antes de "Channels". Revisar que `run` de un comando también cierre la
paleta, igual que los otros (mirar cómo se ejecuta `command.run()` en el archivo).

- [ ] **Step 3: Sidebar**

Agregar, después del `</nav>`:

```tsx
      <button className="side-terminal" type="button" onClick={() => terminal.toggle()} aria-label="Terminal" title="Terminal (Ctrl+`)">
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M3 4l4 4-4 4M8 12h5" />
        </svg>
        <span className="nav-label">Terminal</span>
      </button>
```

Con `import { terminal } from '../store/terminal'` y en `index.css` un estilo
`.side-terminal` que copie el de los botones de `.nav` (mirar `.nav button` en `index.css`).

- [ ] **Step 4: Correr todo**

Run: `cd frontend && npx tsc -b && npx vitest run && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/Sidebar.tsx frontend/src/components/Sidebar.test.tsx frontend/src/components/Palette.tsx frontend/src/components/Palette.test.tsx frontend/src/index.css
git commit -m "feat(frontend): abrir la terminal desde la sidebar y la paleta (fase 6a)"
```

---

### Tarea 9: docs y verificación en la desktop real

**Files:**
- Modify: `docs/ROADMAP.md`
- Modify: `docs/PENDIENTES.md`

- [ ] **Step 1: `docs/ROADMAP.md`**

En la tabla "Estado actual", reemplazar la fila de la fase 6 por:

```markdown
| 6a | Terminal embebida y CLIs de agentes | ✅ Hecha | `fase-6-agentes`, ver `docs/superpowers/specs/2026-09-29-terminal-agentes-design.md` |
| 6b | Acciones de git desde teamup (cambiar de rama, pull, commit, push) | ⬜ No empezada | — |
| 6c | Presencia "trabajando en #N con <CLI>" | ⬜ No empezada | — |
```

Y reescribir la sección "### Fase 6 — Agentes":

```markdown
### Fase 6 — Agentes
teamup no corre agentes: cada persona usa la CLI de su agente (Claude Code, Codex, Cursor
Agent, Gemini CLI, opencode) en una terminal embebida y se loguea con esa CLI. Se divide en
tres:

- **6a — Terminal embebida.** ✅ Hecha. Panel inferior con pestañas, menú de CLIs detectadas
  por el shell de login, comando de instalación precargado sin ejecutar, aviso al cerrar
  con terminales activas. Solo macOS y Linux.
- **6b — Acciones de git.** Cambiar de rama, pull, commit y push sobre el clon local.
- **6c — Presencia de trabajo.** "Fran está trabajando en #12 con Claude Code", sobre los
  campos `activity` y `currentTaskId` de `Presence`. Sin el modelo: las CLIs no lo exponen.

`agent_runs` y el worktree por ejecución salieron del alcance: nada de lo anterior los
necesita.
```

Y actualizar la fecha de "## Estado actual" a `(2026-09-29)`.

- [ ] **Step 2: `docs/PENDIENTES.md`**

Agregar al final de "## 3. Para próximas fases":

```markdown
Anotados al diseñar la fase 6a (`docs/superpowers/specs/2026-09-29-terminal-agentes-design.md`):

- [ ] **Modelo de agentes viejo:** la tabla `agents` (provider, model y system_prompt
      cargados a mano), `chat_configs.agent_id`, `agent_runs` y la UI de agentes de hoy
      (sección Agents de Team, asignar o arrancar agente, notas) chocan con "cada usuario, su
      CLI". Decidir si se borran o se reemplazan.
- [ ] **Terminal en Windows:** hace falta ConPTY y comandos de instalación de Windows.
```

- [ ] **Step 3: Tests completos**

Run:
```bash
cd desktop && go vet ./... && go test ./... && GOOS=windows go vet ./...
cd ../frontend && npx tsc -b && npx vitest run && npm run lint
```
Expected: todo PASS.

- [ ] **Step 4: Rebuild y relanzar la desktop**

```bash
docker compose up -d --wait
(cd server && set -a && source ../.env && set +a && go run ./cmd/server) &
desktop/scripts/build-frontend.sh
(cd desktop && go run ./cmd/teamup)
```

- [ ] **Step 5: Verificar los criterios de "Terminado cuando" del spec**

En la app, uno por uno:
1. `[+]` lista las CLIs instaladas (al menos `claude`), Shell y las no instaladas en gris.
   Probar también con la app compilada abierta desde el Finder (`desktop/cmd/teamup/dist` no
   sirve para esto: usar el binario de `go build -o /tmp/teamup ./cmd/teamup` y abrirlo con
   `open /tmp/teamup`) para confirmar que el `PATH` sale del shell de login.
2. Claude Code abre en la carpeta del repo vinculado, con colores; resize del panel y de la
   ventana reacomoda el texto; copiar y pegar funcionan.
3. Una CLI no instalada deja su comando escrito, sin ejecutar.
4. Salir del agente vuelve al shell; `exit` muestra `[process exited · code 0]`.
5. `yes | head -200000` en una pestaña mientras se escribe en el chat de General: el chat
   sigue fluido.
6. Maximizar, plegar, el divisor y `` Ctrl+` ``; cerrar y abrir la app: la altura se mantiene.
7. Con `sleep 300` corriendo en una pestaña, cerrar la ventana: aparece
   "1 terminal is still running. Quit anyway?". Cancel no cierra; Quit cierra y
   `pgrep -f "sleep 300"` no devuelve nada.

Anotar cualquier criterio que no pase y corregirlo antes de cerrar.

- [ ] **Step 6: Commit**

```bash
git add docs/ROADMAP.md docs/PENDIENTES.md
git commit -m "docs: roadmap y pendientes con la fase 6 dividida y la 6a hecha"
```

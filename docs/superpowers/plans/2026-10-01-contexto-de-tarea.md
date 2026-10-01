# Contexto de tarea para el agente (fase 11) — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que Work on this deje la clone en la rama de la tarea (guardándola en la tarea si
es nueva) y arranque la CLI con un prompt que plantea la tarea.

**Architecture:** el frontend elige o crea la rama con el `GitPort` de la 6b, emite
`task.update { branch }` y arma el prompt con una función pura. El bridge recibe el prompt
en `TerminalOpen`, lo escribe en un archivo `0600` fuera del repo y escribe en la pestaña
`<cli> [flag] "$(cat '<ruta>')"`. El archivo se borra cuando la pestaña termina.

**Tech Stack:** Go 1.27, Wails v3; React 19, Vitest.

**Spec:** [`docs/superpowers/specs/2026-10-01-contexto-de-tarea-design.md`](../specs/2026-10-01-contexto-de-tarea-design.md)

## Global Constraints

- Rama `fase-11-contexto-agente`. Un commit local por tarea. No push, no merge.
- Sin cambios en `server/` ni en Postgres.
- Nombre de rama: `task-<seq>-<slug>`, slug ASCII `[a-z0-9-]`, ≤ 40 caracteres, sin guiones en los bordes; slug vacío → `task-<seq>`.
- Prompt: Markdown con `# Task #<seq>: <title>`, `Branch:`, `## Description` ("(none)" si vacía), `## Checklist`, `## Recent conversation` (últimos 20; título `(last 20 messages)` solo si había más), cuerpos cortados a 2000 con `…`, fecha local `YYYY-MM-DD HH:MM`, última línea fija `Work on this task in this repository. Ask before doing anything destructive.`
- Archivo de contexto: `<ContextDir>/<taskID>.md`, carpeta `0700`, archivo `0600`; `taskID` debe cumplir `^[A-Za-z0-9_-]+$`; se borra en el `OnExit` de la pestaña.
- `Input` con prompt: `<binary> [<PromptFlag> ]"$(cat '<ruta>')"\r`; `'` en la ruta → `'\''`. `PromptFlag`: claude/codex/cursor `""`, gemini `"-i"`, opencode `"--prompt"`.
- CLI no instalada o Shell con prompt: `Notice` incluye `Task context: <ruta>`; error al escribir: `Notice` incluye `Could not write the task context` y la CLI arranca sin prompt.
- Nunca abrir la pestaña tras un fallo de git sin que la persona elija **Open anyway**.
- Métodos exportados de `Bridge` = métodos de Wails (`TestMethodSetMatchesBridgeApi`): la configuración nueva va en campos, no en métodos.
- Textos de UI en inglés; comentarios en inglés; docs en español.

## Review Focus

- **Ruta de datos con espacios** (`~/Library/Application Support/teamup/context`): el comando citado funciona. Test en la tarea 1 (ruta con espacio y comilla simple, shell real).
- **Mensajes con `"`, `$`, backticks, `\` y saltos de línea**: llegan intactos como un único argumento. Test en la tarea 1 (shell real).
- **`taskID` con `/` o `..`**: nunca escribe fuera de la carpeta de contexto. Test en la tarea 1.
- **Doble clic en Work on this o en el menú**: una sola pestaña y un solo cambio de rama. Test en la tarea 3.
- **Tarea sin rama cuyo slug ya existe como rama local**: checkout y se guarda, sin error de "already exists". Test en la tarea 3.

---

### Task 1: el desktop entrega el prompt a la CLI

**Files:**
- Modify: `desktop/internal/agentcli/agentcli.go`, `desktop/internal/bridge/terminal.go`, `desktop/internal/bridge/bridge.go`, `desktop/cmd/teamup/main.go`
- Test: `desktop/internal/agentcli/agentcli_test.go`, `desktop/internal/bridge/terminal_test.go`, `desktop/internal/bridge/pushes_test.go` (llamadas a `TerminalOpen`)
- Modify: `frontend/src/client/types.ts`, `frontend/src/client/bridgeClient.ts`, `frontend/src/test/fakeClient.ts`
- Test: `frontend/src/client/bridgeClient.test.ts`
- Modify: `shared/api.md`, `AGENTS.md`

**Interfaces:**
- Produces (Go): `agentcli.CLI.PromptFlag string`;
  `func (b *Bridge) TerminalOpen(cli, taskID string, taskSeq int, prompt string, cols, rows int) (termsvc.Info, error)`;
  campo `Bridge.ContextDir string` (vacío → `<os.UserConfigDir()>/teamup/context`).
- Produces (TS): `TerminalTask = { id: string; seq: number; prompt?: string }`;
  `BridgeApi.TerminalOpen(cli, taskId, taskSeq, prompt, cols, rows)`.

- [ ] **Step 1: tests de Go**

`agentcli_test.go`:

```go
func TestPromptFlags(t *testing.T) {
	want := map[string]string{"claude": "", "codex": "", "cursor": "", "gemini": "-i", "opencode": "--prompt"}
	for id, flag := range want {
		c, ok := agentcli.Find(id)
		if !ok || c.PromptFlag != flag {
			t.Fatalf("%s: flag = %q, want %q", id, c.PromptFlag, flag)
		}
	}
}
```

`terminal_test.go` (usa `terminalBridge`, `capture`, `waitFor`; el detector falso de ese
helper marca `claude` como instalado; actualizar todas las llamadas existentes
`TerminalOpen(cli, taskID, seq, cols, rows)` del paquete a
`TerminalOpen(cli, taskID, seq, "", cols, rows)`):

```go
func contextBridge(t *testing.T) (*bridge.Bridge, *capture, string) {
	t.Helper()
	b, em := terminalBridge(t)
	dir := filepath.Join(t.TempDir(), "Application Support", "it's here")
	b.ContextDir = dir
	return b, em, dir
}

func TestTerminalOpenWritesThePromptFile(t *testing.T) {
	b, em, dir := contextBridge(t)
	info, err := b.TerminalOpen("claude", "task-12", 12, "# Task #12\nbody", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "task-12.md")
	body, err := os.ReadFile(path)
	if err != nil || string(body) != "# Task #12\nbody" {
		t.Fatalf("file = %q, %v", body, err)
	}
	if st, _ := os.Stat(path); st.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %v", st.Mode().Perm())
	}
	if st, _ := os.Stat(dir); st.Mode().Perm() != 0o700 {
		t.Fatalf("dir mode = %v", st.Mode().Perm())
	}
	quoted := "'" + strings.ReplaceAll(path, "'", `'\''`) + "'"
	waitFor(t, "typed command", func() bool { return strings.Contains(em.text(info.ID), `claude "$(cat `+quoted+`)"`) })
	b.TerminalWrite(info.ID, "exit\r")
	waitFor(t, "file removed on exit", func() bool { _, err := os.Stat(path); return errors.Is(err, fs.ErrNotExist) })
}

func TestTerminalOpenPromptForShellAndMissingCLI(t *testing.T) {
	b, em, dir := contextBridge(t)
	shell, err := b.TerminalOpen("", "task-1", 1, "ctx", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "task-1.md")
	waitFor(t, "shell notice", func() bool { return strings.Contains(em.text(shell.ID), "Task context: "+path) })
	codex, err := b.TerminalOpen("codex", "task-2", 2, "ctx", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "install + notice", func() bool {
		out := em.text(codex.ID)
		return strings.Contains(out, "npm install -g @openai/codex") && strings.Contains(out, "Task context: ")
	})
}

func TestTerminalOpenRejectsAnUnsafeTaskID(t *testing.T) {
	b, _, dir := contextBridge(t)
	if _, err := b.TerminalOpen("claude", "../evil", 1, "x", 80, 24); err == nil {
		t.Fatal("a task id with path characters must be rejected")
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(dir), "evil.md")); err == nil {
		t.Fatal("wrote outside the context dir")
	}
}

func TestTerminalOpenWithoutContextFileStillOpens(t *testing.T) {
	b, em := terminalBridge(t)
	blocker := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(blocker, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	b.ContextDir = filepath.Join(blocker, "sub") // cannot be created
	info, err := b.TerminalOpen("claude", "task-3", 3, "ctx", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "notice and bare CLI", func() bool {
		out := em.text(info.ID)
		return strings.Contains(out, "Could not write the task context") && strings.Contains(out, "claude")
	})
}

// The prompt must reach the CLI as one argument, byte for byte, whatever it contains.
func TestPromptArrivesIntactThroughARealShell(t *testing.T) {
	b, em, _ := contextBridge(t)
	bin := t.TempDir()
	// A fake "claude" on PATH that prints its first argument between markers.
	script := "#!/bin/sh\nprintf '<<%s>>' \"$1\"\n"
	if err := os.WriteFile(filepath.Join(bin, "claude"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	tsh := filepath.Join(t.TempDir(), "testsh")
	body := "#!/bin/sh\nPATH=" + bin + ":/usr/bin:/bin; export PATH\nexec /bin/sh -i\n"
	if err := os.WriteFile(tsh, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	b.Terminals = termsvc.New(em, termsvc.Options{Shell: tsh})
	t.Cleanup(b.Terminals.CloseAll)
	prompt := "line one\nsay \"hi\" $HOME `id` \\ it's\nend"
	info, err := b.TerminalOpen("claude", "task-9", 9, prompt, 200, 24)
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "fake claude output", func() bool { return strings.Contains(em.text(info.ID), "<<line one") })
	out := em.text(info.ID)
	got := out[strings.LastIndex(out, "<<")+2:]
	got = got[:strings.Index(got, ">>")]
	got = strings.ReplaceAll(got, "\r\n", "\n")
	if got != prompt {
		t.Fatalf("prompt = %q, want %q", got, prompt)
	}
}
```

(Sumar `errors`, `io/fs` y `termsvc` a los imports si faltan. El PTY convierte `\n` en
`\r\n` en la salida: por eso el `ReplaceAll`.)

- [ ] **Step 2: correr y ver que falla**

Run: `cd desktop && go test ./internal/agentcli/ ./internal/bridge/ -run 'PromptFlags|Prompt|ContextFile|UnsafeTaskID'`
Expected: FAIL de compilación (`PromptFlag`, `ContextDir`, aridad de `TerminalOpen`).

- [ ] **Step 3: implementar en Go**

`agentcli.go`: `type CLI struct { ID, Name, Binary, InstallCommand, PromptFlag string }`;
en `Catalog`, `PromptFlag: "-i"` para gemini y `PromptFlag: "--prompt"` para opencode; con
un comentario: "PromptFlag passes an initial prompt and stays interactive; empty means a
positional argument."

`bridge.go`: campo en `Bridge`, junto a `Terminals`:

```go
	// ContextDir holds the task prompts handed to agent CLIs; empty means
	// <UserConfigDir>/teamup/context. A field, so it is not bound on window.teamup.
	ContextDir string
```

`terminal.go`:

```go
var safeTaskID = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

func (b *Bridge) TerminalOpen(cli, taskID string, taskSeq int, prompt string, cols, rows int) (termsvc.Info, error) {
	if !b.Terminals.Supported() {
		return termsvc.Info{}, errTerminalUnsupported
	}
	if taskID != "" && !safeTaskID.MatchString(taskID) {
		return termsvc.Info{}, &Error{Code: "bad_request", Message: "invalid task id"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	var notices []string
	ctxFile := ""
	if prompt != "" && taskID != "" {
		path, err := b.writeContext(taskID, prompt)
		if err != nil {
			notices = append(notices, "Could not write the task context")
		} else {
			ctxFile = path
		}
	}
	onExit := b.scanPushes
	if ctxFile != "" {
		onExit = func() {
			_ = os.Remove(ctxFile)
			b.scanPushes()
		}
	}
	opts := termsvc.OpenOptions{CLI: cli, Title: "Shell", TaskID: taskID, Cols: cols, Rows: rows, OnExit: onExit}
	installed := false
	if cli != "" {
		c, ok := agentcli.Find(cli)
		if !ok {
			return termsvc.Info{}, errTerminalFailed
		}
		opts.Title = c.Name
		opts.Input = c.InstallCommand
		for _, s := range b.CLIs.Detect(ctx, false).CLIs {
			if s.ID == cli && s.Installed {
				installed = true
				opts.Input = c.Binary + "\r"
				if ctxFile != "" {
					opts.Input = launchWithPrompt(c, ctxFile)
				}
			}
		}
	}
	if ctxFile != "" && !installed {
		notices = append(notices, "Task context: "+ctxFile)
	}
	if taskID != "" { ...títulos sin cambios... }
	dir, dirNotice := b.terminalDir(ctx)
	opts.Dir = dir
	if dirNotice != "" {
		notices = append([]string{dirNotice}, notices...)
	}
	opts.Notice = strings.Join(notices, "\r\n")
	...resto sin cambios...
}

// writeContext stores a task prompt outside the repository, readable only by the user.
func (b *Bridge) writeContext(taskID, prompt string) (string, error) {
	dir := b.ContextDir
	if dir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			return "", err
		}
		dir = filepath.Join(base, "teamup", "context")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	path := filepath.Join(dir, taskID+".md")
	if err := os.WriteFile(path, []byte(prompt), 0o600); err != nil {
		return "", err
	}
	return path, os.Chmod(path, 0o600) // WriteFile keeps the mode of an existing file
}

// launchWithPrompt types the CLI with the prompt file's contents as its first message.
// The contents never pass through the shell parser: "$(cat …)" expands to one word.
func launchWithPrompt(c agentcli.CLI, path string) string {
	quoted := "'" + strings.ReplaceAll(path, "'", `'\''`) + "'"
	arg := `"$(cat ` + quoted + `)"`
	if c.PromptFlag != "" {
		arg = c.PromptFlag + " " + arg
	}
	return c.Binary + " " + arg + "\r"
}
```

`MkdirAll` no cambia los permisos de una carpeta que ya existe: después de crearla,
`os.Chmod(dir, 0o700)`. Sumar `regexp`, `path/filepath` y `strings` a los imports.

`main.go`: no hace falta tocarlo (el valor vacío usa `UserConfigDir`); si `main` ya calcula
`dataDir`, asignar `br.ContextDir = filepath.Join(dataDir, "context")` para que las dos
rutas salgan del mismo lugar.

- [ ] **Step 4: correr Go**

Run: `cd desktop && go test -count=1 ./...`
Expected: PASS.

- [ ] **Step 5: frontend del puerto**

`bridgeClient.test.ts`: la expectativa existente pasa a
`toHaveBeenCalledWith('claude', '', 0, '', 80, 24)` y la de la tarea a
`toHaveBeenLastCalledWith('claude', 'task-12', 12, '', 80, 24)`; sumar
`await client.terminal.open('claude', 80, 24, { id: 'task-12', seq: 12, prompt: 'P' })` con
`toHaveBeenLastCalledWith('claude', 'task-12', 12, 'P', 80, 24)`.

Run: `cd frontend && npx vitest run src/client/bridgeClient.test.ts` → FAIL.

`types.ts`: `export type TerminalTask = { id: string; seq: number; prompt?: string }`.
`bridgeClient.ts`: `TerminalOpen(cli: string, taskId: string, taskSeq: number, prompt: string, cols: number, rows: number)`
y `this.api.TerminalOpen(cli, task?.id ?? '', task?.seq ?? 0, task?.prompt ?? '', cols, rows)`.
`fakeClient.ts`: sin cambios de firma (ya recibe `task`).

Run: `cd frontend && npx vitest run && npx tsc --noEmit` → PASS.

- [ ] **Step 6: docs**

`shared/api.md`: en el puerto, `open(cli, cols, rows, task?: { id: string; seq: number; prompt?: string })`;
en la sección de la terminal, después del párrafo de la 6c: "With a `prompt`, the desktop
writes it to `<UserConfigDir>/teamup/context/<taskId>.md` (folder `0700`, file `0600`,
deleted when the tab ends; `taskId` must match `[A-Za-z0-9_-]+`) and starts an installed
CLI with `"$(cat '<path>')"` as its initial prompt (`-i` for Gemini CLI, `--prompt` for
opencode, a positional argument otherwise). For a CLI that is not installed, or a plain
shell, the tab shows `Task context: <path>` instead. If the file cannot be written the CLI
starts without a prompt and the tab says so."

`AGENTS.md`, Desktop: "- Task prompts for agent CLIs are written to `<UserConfigDir>/teamup/context/` (`0600`) and deleted when their terminal tab ends."

- [ ] **Step 7: commit**

```bash
git add desktop frontend/src shared/api.md AGENTS.md
git commit -m "feat(desktop): la CLI arranca con el prompt de la tarea (fase 11)"
```

---

### Task 2: nombre de rama y prompt de la tarea

**Files:**
- Create: `frontend/src/lib/taskPrompt.ts`
- Test: `frontend/src/lib/taskPrompt.test.ts`

**Interfaces:**
- Produces:

```ts
export function branchFor(seq: number, title: string): string
export type TaskPromptInput = {
  seq: number
  title: string
  description: string
  branch: string | null
  checklist: { text: string; done: boolean }[]
  messages: { author: string; at: string; body: string }[] // oldest first
}
export function taskPrompt(input: TaskPromptInput): string
export const TASK_INSTRUCTION = 'Work on this task in this repository. Ask before doing anything destructive.'
```

- [ ] **Step 1: tests**

```ts
import { describe, expect, it } from 'vitest'
import { branchFor, TASK_INSTRUCTION, taskPrompt, type TaskPromptInput } from './taskPrompt'

describe('branchFor', () => {
  it('slugs the title', () => {
    expect(branchFor(12, 'Login con GitHub')).toBe('task-12-login-con-github')
    expect(branchFor(3, 'Añadir acción: «pagar» ya!')).toBe('task-3-anadir-accion-pagar-ya')
    expect(branchFor(4, '🚀 Ship   it 🚀')).toBe('task-4-ship-it')
  })
  it('falls back to the number', () => {
    expect(branchFor(5, '')).toBe('task-5')
    expect(branchFor(6, '!!! ???')).toBe('task-6')
  })
  it('caps the slug at 40 characters without a trailing dash', () => {
    const b = branchFor(7, 'a'.repeat(39) + ' bcd')
    const slug = b.slice('task-7-'.length)
    expect(slug.length).toBeLessThanOrEqual(40)
    expect(slug.endsWith('-')).toBe(false)
    expect(slug).toBe('a'.repeat(39))
  })
})

const base: TaskPromptInput = {
  seq: 12, title: 'Login con GitHub', description: 'Use OAuth.', branch: 'task-12-login-con-github',
  checklist: [{ text: 'Register app', done: true }, { text: 'Callback', done: false }],
  messages: [{ author: 'Ana', at: '2026-09-30T17:02:00Z', body: 'Use the org app' }],
}

describe('taskPrompt', () => {
  it('renders every section and ends with the instruction', () => {
    const p = taskPrompt(base)
    expect(p.startsWith('# Task #12: Login con GitHub\n')).toBe(true)
    expect(p).toContain('\nBranch: task-12-login-con-github\n')
    expect(p).toContain('## Description\nUse OAuth.\n')
    expect(p).toContain('## Checklist\n- [x] Register app\n- [ ] Callback\n')
    expect(p).toContain('## Recent conversation\n- Ana (')
    expect(p).toContain('): Use the org app')
    expect(p.trimEnd().endsWith(TASK_INSTRUCTION)).toBe(true)
  })

  it('omits what is empty and says (none) for no description', () => {
    const p = taskPrompt({ ...base, description: '  ', branch: null, checklist: [], messages: [] })
    expect(p).toContain('## Description\n(none)\n')
    expect(p).not.toContain('Branch:')
    expect(p).not.toContain('## Checklist')
    expect(p).not.toContain('## Recent conversation')
  })

  it('keeps the last 20 messages, oldest first, and says so', () => {
    const messages = Array.from({ length: 25 }, (_, i) => ({ author: 'A', at: '2026-09-30T10:00:00Z', body: `m${i}` }))
    const p = taskPrompt({ ...base, messages })
    expect(p).toContain('## Recent conversation (last 20 messages)')
    expect(p).not.toContain('): m4\n')
    expect(p.indexOf('): m5')).toBeLessThan(p.indexOf('): m24'))
  })

  it('cuts long bodies and indents multi-line ones', () => {
    const p = taskPrompt({ ...base, messages: [
      { author: 'A', at: '2026-09-30T10:00:00Z', body: 'x'.repeat(2100) },
      { author: 'B', at: '2026-09-30T10:00:00Z', body: 'one\ntwo' },
    ] })
    expect(p).toContain('x'.repeat(2000) + '…')
    expect(p).not.toContain('x'.repeat(2001))
    expect(p).toContain('): one\n  two')
  })

  it('formats the time in local time', () => {
    const at = new Date(2026, 8, 30, 9, 5).toISOString()
    expect(taskPrompt({ ...base, messages: [{ author: 'A', at, body: 'b' }] })).toContain('- A (2026-09-30 09:05): b')
  })
})
```

- [ ] **Step 2: correr y ver que falla**

Run: `cd frontend && npx vitest run src/lib/taskPrompt.test.ts`
Expected: FAIL (`Failed to resolve import "./taskPrompt"`).

- [ ] **Step 3: implementar**

```ts
/** The branch and the first prompt an agent CLI gets for a task (fase 11). */

export const TASK_INSTRUCTION = 'Work on this task in this repository. Ask before doing anything destructive.'

const MAX_MESSAGES = 20
const MAX_BODY = 2000
const MAX_SLUG = 40

/** task-<seq>-<slug>, the slug an ASCII, dash-separated form of the title. */
export function branchFor(seq: number, title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/, '')
  return slug ? `task-${seq}-${slug}` : `task-${seq}`
}

export type TaskPromptInput = {
  seq: number
  title: string
  description: string
  branch: string | null
  checklist: { text: string; done: boolean }[]
  messages: { author: string; at: string; body: string }[]
}

const pad = (n: number) => String(n).padStart(2, '0')

function localTime(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function body(text: string): string {
  const cut = text.length > MAX_BODY ? text.slice(0, MAX_BODY) + '…' : text
  return cut.replace(/\n/g, '\n  ')
}

export function taskPrompt(input: TaskPromptInput): string {
  const out: string[] = [`# Task #${input.seq}: ${input.title}`, '']
  if (input.branch) out.push(`Branch: ${input.branch}`, '')
  out.push('## Description', input.description.trim() || '(none)', '')
  if (input.checklist.length > 0) {
    out.push('## Checklist', ...input.checklist.map((c) => `- [${c.done ? 'x' : ' '}] ${c.text}`), '')
  }
  if (input.messages.length > 0) {
    const recent = input.messages.slice(-MAX_MESSAGES)
    out.push(input.messages.length > MAX_MESSAGES ? `## Recent conversation (last ${MAX_MESSAGES} messages)` : '## Recent conversation')
    out.push(...recent.map((m) => `- ${m.author} (${localTime(m.at)}): ${body(m.body)}`), '')
  }
  out.push(TASK_INSTRUCTION, '')
  return out.join('\n')
}
```

- [ ] **Step 4: correr**

Run: `cd frontend && npx vitest run src/lib/taskPrompt.test.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: commit**

```bash
git add frontend/src/lib/taskPrompt.ts frontend/src/lib/taskPrompt.test.ts
git commit -m "feat(frontend): rama y prompt de la tarea para el agente (fase 11)"
```

---

### Task 3: Work on this cambia de rama y pasa el contexto

**Files:**
- Create: `frontend/src/store/workOnTask.ts`
- Modify: `frontend/src/views/TaskDetail.tsx`, `frontend/src/index.css`
- Test: `frontend/src/views/TaskDetail.test.tsx`

**Interfaces:**
- Consumes: `branchFor`, `taskPrompt` (tarea 2); `TerminalTask.prompt` (tarea 1);
  `client.git.folder()`, `client.git.branches()`, `client.git.checkout(name)`,
  `client.git.createBranch(name)`; `useWorkspace()` → `dispatch`, `reloadGit`, `index`;
  `terminal.openTab(cli, cols, rows, task)`, `terminal.focusTask(id)`.
- Produces:

```ts
export function useWorkOnTask(task: Task): {
  start(cli: string): Promise<void>
  busy: boolean
  error: { message: string; cli: string } | null
  openAnyway(): Promise<void>
  dismiss(): void
}
```

- [ ] **Step 1: tests**

En `TaskDetail.test.tsx` (mismo archivo de la 6c, mismos helpers `openDetail`), un `describe`
nuevo. `pick(name)` abre el menú y elige la CLI:

```tsx
async function pick(name = 'Claude Code') {
  fireEvent.click(await screen.findByRole('button', { name: 'Work on this' }))
  fireEvent.click(await screen.findByRole('menuitem', { name }))
}

describe('Work on this with task context (fase 11)', () => {
  afterEach(async () => {
    const { resetTerminalStore } = await import('../store/terminal')
    resetTerminalStore()
  })

  it('creates the task branch, saves it and opens the CLI with the prompt', async () => {
    const { client } = await openDetail()
    client.mutated = []
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.git.createBranch).toHaveBeenCalledWith('task-12-login')
    expect(client.mutated.flat()).toContainEqual(expect.objectContaining({ op: 'task.update', entityId: 'task-12', payload: { branch: 'task-12-login' } }))
    const [, , , task] = client.terminal.open.mock.lastCall!
    expect(task).toMatchObject({ id: 'task-12', seq: 12 })
    expect(task.prompt).toContain('# Task #12: Login')
    expect(task.prompt).toContain('Branch: task-12-login')
  })

  it('checks out the branch the task already has', async () => {
    const { client } = await openDetail({ tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'feat/login' })] })
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.git.checkout).toHaveBeenCalledWith('feat/login')
    expect(client.git.createBranch).not.toHaveBeenCalled()
  })

  it('reuses a local branch with the task name instead of creating it', async () => {
    const client = await freshClient()
    client.git.branches.mockResolvedValue(['main', 'task-12-login'])
    await openDetail({}, client)
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.git.checkout).toHaveBeenCalledWith('task-12-login')
    expect(client.git.createBranch).not.toHaveBeenCalled()
    expect(client.mutated.flat()).toContainEqual(expect.objectContaining({ op: 'task.update', payload: { branch: 'task-12-login' } }))
  })

  it('does not touch git when already on the task branch', async () => {
    const client = await freshClient()
    client.git.folder.mockResolvedValue({ path: '/repo', state: 'linked', branch: 'feat/login' })
    await openDetail({ tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'feat/login' })] }, client)
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.git.checkout).not.toHaveBeenCalled()
    expect(client.git.createBranch).not.toHaveBeenCalled()
  })

  it('without a linked folder it opens with the prompt and no branch', async () => {
    const client = await freshClient()
    client.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' })
    await openDetail({}, client)
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.git.createBranch).not.toHaveBeenCalled()
    expect(client.terminal.open.mock.lastCall![3].prompt).not.toContain('Branch:')
  })

  it('on a git error shows it and opens only on Open anyway, with the current branch', async () => {
    const client = await freshClient()
    client.git.createBranch.mockRejectedValue(Object.assign(new Error('Your local changes would be overwritten'), { code: 'git_failed' }))
    await openDetail({}, client)
    await pick()
    expect(await screen.findByText('Your local changes would be overwritten')).toBeTruthy()
    expect(client.terminal.open).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open anyway' }))
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.terminal.open.mock.lastCall![3].prompt).toContain('Branch: main')
    expect(screen.queryByText('Your local changes would be overwritten')).toBeNull()
  })

  it('Cancel clears the error without opening', async () => {
    const client = await freshClient()
    client.git.createBranch.mockRejectedValue(new Error('nope'))
    await openDetail({}, client)
    await pick()
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('nope')).toBeNull()
    expect(client.terminal.open).not.toHaveBeenCalled()
  })

  it('shows Preparing… and opens a single tab on a double pick', async () => {
    const client = await freshClient()
    let release!: () => void
    client.git.createBranch.mockImplementation(() => new Promise((r) => { release = () => r({ path: '/repo', state: 'linked', branch: 'task-12-login' }) }))
    await openDetail({}, client)
    await pick()
    const busy = await screen.findByRole('button', { name: 'Preparing…' })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    await act(async () => release())
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalledTimes(1))
    expect(client.git.createBranch).toHaveBeenCalledTimes(1)
  })
})
```

El test de la 6c `'Work on this opens a tab for the task with the picked CLI'` pasa a
esperar `toHaveBeenLastCalledWith('claude', 80, 24, expect.objectContaining({ id: 'task-12', seq: 12 }))`.

- [ ] **Step 2: correr y ver que falla**

Run: `cd frontend && npx vitest run src/views/TaskDetail.test.tsx`
Expected: FAIL (no se llama a `createBranch`, no hay `prompt`).

- [ ] **Step 3: implementar el hook**

`frontend/src/store/workOnTask.ts`:

```ts
/**
 * Work on this (fase 11): put the clone on the task's branch, saving a new one on the task,
 * then open the task's terminal tab with a prompt that sets the task up for the agent.
 */
import { useCallback, useRef, useState } from 'react'
import { client } from '../client'
import { branchFor, taskPrompt } from '../lib/taskPrompt'
import { displayName } from '../lib/names'
import { terminal } from './terminal'
import { useWorkspace } from './workspace'
import type { Task } from '../types'

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Could not switch branch')

export function useWorkOnTask(task: Task) {
  const { dispatch, reloadGit, index } = useWorkspace()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; cli: string } | null>(null)
  const running = useRef(false)

  const open = useCallback(
    async (cli: string, branch: string | null) => {
      const prompt = taskPrompt({
        seq: task.seq,
        title: task.title,
        description: task.description,
        branch,
        checklist: task.checklist,
        messages: task.conversation.map((m) => {
          const author = index.membersById.get(m.authorId)
          return { author: author ? displayName(author) : m.authorId, at: m.at, body: m.body }
        }),
      })
      await terminal.openTab(cli, 80, 24, { id: task.id, seq: task.seq, prompt })
    },
    [task, index],
  )

  const start = useCallback(
    async (cli: string) => {
      if (running.current) return
      running.current = true
      setBusy(true)
      setError(null)
      try {
        const folder = await client.git.folder()
        if (folder.state !== 'linked') {
          await open(cli, null)
          return
        }
        const target = task.branch ?? branchFor(task.seq, task.title)
        if (folder.branch !== target) {
          try {
            if (task.branch || (await client.git.branches()).includes(target)) await client.git.checkout(target)
            else await client.git.createBranch(target)
          } catch (err) {
            setError({ message: messageOf(err), cli })
            return
          }
          if (!task.branch) dispatch({ type: 'update-task', taskId: task.id, patch: { branch: target } })
          reloadGit()
        }
        await open(cli, target)
      } finally {
        running.current = false
        setBusy(false)
      }
    },
    [task, open, dispatch, reloadGit],
  )

  const openAnyway = useCallback(async () => {
    const pending = error
    if (!pending) return
    setError(null)
    const folder = await client.git.folder().catch(() => null)
    await open(pending.cli, folder?.state === 'linked' ? folder.branch : null)
  }, [error, open])

  return { start, busy, error, openAnyway, dismiss: () => setError(null) }
}
```

Si `task.branch` existe pero el `dispatch` de `update-task` con el mismo valor se emitiría
igual, no emitirlo (la condición `!task.branch` ya lo evita). Si `displayName` vive en otro
módulo, importarlo de donde lo importa `TaskDetail`.

- [ ] **Step 4: usar el hook en WorkOnThis**

En `TaskDetail.tsx`, `WorkOnThis`:

```tsx
function WorkOnThis({ task }: { task: Task }) {
  const [supported, setSupported] = useState(false)
  const [menu, setMenu] = useState(false)
  const work = useWorkOnTask(task)
  ...efecto de supported sin cambios...
  if (!supported) return null
  return (
    <span className="work-on-this">
      <button
        className="pill"
        type="button"
        aria-haspopup="menu"
        aria-expanded={menu}
        disabled={work.busy}
        onClick={() => {
          if (!terminal.focusTask(task.id)) setMenu(!menu)
        }}
      >
        {work.busy ? 'Preparing…' : 'Work on this'}
      </button>
      {menu && (
        <CliMenu
          onClose={() => setMenu(false)}
          onPick={(cli) => {
            setMenu(false)
            void work.start(cli)
          }}
        />
      )}
      {work.error && (
        <span className="work-error" role="alert">
          <span>{work.error.message}</span>
          <button className="btn" type="button" onClick={() => void work.openAnyway()}>
            Open anyway
          </button>
          <button className="btn" type="button" onClick={work.dismiss}>
            Cancel
          </button>
        </span>
      )}
    </span>
  )
}
```

`index.css`: `.work-error` con `display: flex; gap: 8px; align-items: center; color: var(--danger);`
y, como la fila va dentro de `.pills`, que ocupe una línea propia (`flex-basis: 100%` si
`.pills` es flex, o `display: block` si no lo es).

- [ ] **Step 5: correr**

Run: `cd frontend && npx vitest run && npx tsc --noEmit && npx oxlint`
Expected: PASS.

- [ ] **Step 6: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): Work on this cambia a la rama de la tarea y le pasa el contexto a la CLI (fase 11)"
```

---

### Task 4: docs y prueba en la app real

**Files:**
- Modify: `docs/ROADMAP.md`, `docs/PENDIENTES.md`

- [ ] **Step 1: roadmap**

- Fila 11: `| 11 | Contexto de tarea para el agente ("Trabajar en esto") | ✅ Hecha | \`fase-11-contexto-agente\`, ver \`docs/superpowers/specs/2026-10-01-contexto-de-tarea-design.md\` |`
- Sección "Fase 11": agregar al final "✅ Hecha. Work on this cambia a la rama de la tarea (o crea `task-N-<slug>` y la guarda en la tarea) y arranca la CLI con un prompt con título, descripción, checklist y los últimos 20 mensajes del hilo."

- [ ] **Step 2: pendientes**

En el ítem "Menores de la revisión final de la 6c", quitar "doble clic rápido en Work on
this abre dos pestañas, y" dejando "una CLI no instalada igual publica "Working on … with
<CLI>"".

- [ ] **Step 3: verificación completa**

```bash
cd desktop && go test -count=1 ./... && go vet ./...
cd ../frontend && npx vitest run && npx tsc --noEmit && npx oxlint
```

Expected: todo PASS.

- [ ] **Step 4: app real**

Recompilar el frontend (`desktop/scripts/build-frontend.sh`) y relanzar el desktop (cambió
Go del desktop) en background con timeout de 2 h; el server no cambió. Verificar a mano (la
persona): Work on this en una tarea sin rama crea `task-N-<slug>`, la guarda y abre la CLI
con el prompt; en una tarea con rama cambia a ella; con cambios que chocan aparece la fila
de error y Open anyway abre en la rama actual.

- [ ] **Step 5: commit**

```bash
git add docs
git commit -m "docs: roadmap y pendientes con la fase 11 hecha"
```

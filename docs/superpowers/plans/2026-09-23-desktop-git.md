# Git y carpeta del workspace en la desktop (fase 3b): plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usar superpowers:executing-plans (el usuario pide implementación inline, sin subagentes; ver memoria `inline-implementation`) o superpowers:subagent-driven-development si el usuario lo elige. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** que Project en la desktop se vincule a un clon local (clonando o eligiendo una carpeta) y muestre árbol, contenido, cambios sin commitear y rama reales, recordando la carpeta entre reinicios.

**Arquitectura:** `gitsvc` (go-git para leer, `git` del sistema para clonar) queda testeado y suma `IsRepo`, `Clone` y `Status.Changes`. `localstore` guarda la carpeta por dispositivo y workspace (`device_workspaces`). El bridge abre el clon del workspace activo y reemplaza los stubs de fase 3b. El frontend extiende `GitPort`, gatea Project con una pantalla de vincular y suma marcas de status, rama y refresco.

**Stack:** Go 1.x + go-git v5 + Wails v3 beta.17 + SQLite (modernc) en `desktop/`; React 19 + TypeScript + Vitest en `frontend/`.

**Spec:** `docs/superpowers/specs/2026-09-23-desktop-git-design.md`

## Restricciones globales

- Nada de backend nuevo: el server no cambia. La URL del repo no se guarda en el server.
- teamup nunca pide, ve ni guarda credenciales de Git. Clonar usa `git` del sistema con `GIT_TERMINAL_PROMPT=0` y `GIT_SSH_COMMAND="ssh -o BatchMode=yes"` salvo que el usuario ya tenga `GIT_SSH_COMMAND` o `core.sshCommand`.
- Project es solo lectura; acciones de git (rama, pull, commit, push) son fase 6.
- `shared/api.md` y `shared/entities.md` mandan; si el código cambia el contrato, la spec cambia en el mismo corte.
- Un corte, un commit, en `fase-3b-git`. Commits en español, conventional commits, con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Textos de UI en inglés. Sin usuarios ni datos inventados (tests con ids genéricos).
- Tests Go sin red: los clones usan un repo local como remoto. Los que necesitan `git` del sistema hacen `t.Skip` si no está.

## Foco de revisión

Casos que la spec implica y que ningún test de corte cubre solo; cada uno tiene su test en la tarea indicada:

1. **Clon fallido con carpeta de destino preexistente vacía:** falla y la carpeta sigue existiendo (Tarea 2).
2. **Carpeta vinculada que se borra o se renombra con la app abierta:** el estado pasa a `missing` y las lecturas responden `not_linked`, no un error genérico (Tarea 4).
3. **Elegir una subcarpeta del clon en "Use an existing folder":** se vincula la raíz del repo, no la subcarpeta (Tarea 2 y Tarea 4).
4. **Archivo borrado desde HEAD:** aparece en "Deleted" y al elegirlo no se pide su contenido al disco (Tarea 6).
5. **Picker cancelado:** no se llama `link`/`clone` ni se muestra error (Tarea 5).

## Mapa de archivos

Crear:
- `desktop/internal/gitsvc/gitsvc_test.go`: helpers de repos temporales y tests de lectura.
- `desktop/internal/gitsvc/clone.go`, `clone_test.go`: `IsRepo`, `Clone`, `CloneError`.
- `desktop/internal/bridge/git.go`: métodos de carpeta y `Git*` del bridge.
- `desktop/internal/bridge/git_test.go`.
- `frontend/src/views/LinkRepo.tsx`: pantalla de vincular.
- `frontend/src/views/Project.test.tsx`, `frontend/src/client/bridgeClient.test.ts`.

Modificar:
- `desktop/internal/gitsvc/status.go`, `dto.go` (`Changes`), `service.go` (errores nuevos).
- `desktop/internal/localstore/store.go`, `sqlite.go`, `sqlite_test.go`.
- `desktop/internal/bridge/bridge.go` (workspace activo, borrar stubs), `bridge_test.go`.
- `desktop/internal/shell/bridgeshim.go` (`Methods`), `desktop/cmd/teamup/main.go` (picker).
- `shared/api.md` (contrato local-first).
- `frontend/src/client/types.ts`, `bridgeClient.ts`, `httpClient.ts`; `frontend/src/test/fakeClient.ts`.
- `frontend/src/store/workspace.tsx`, `selectors.ts`; `frontend/src/views/Project.tsx`; `frontend/src/index.css`.
- `docs/ROADMAP.md`, `docs/specs/desktop-local-first.md`.

---

### Tarea 1: tests de lectura de `gitsvc` y `Status.Changes` (corte 1a)

**Archivos:**
- Crear: `desktop/internal/gitsvc/gitsvc_test.go`
- Modificar: `desktop/internal/gitsvc/dto.go`, `desktop/internal/gitsvc/status.go`

**Interfaces:**
- Produce: `type Change struct { Path string \`json:"path"\`; Kind string \`json:"kind"\` }`; constantes `ChangeModified = "modified"`, `ChangeAdded = "added"`, `ChangeDeleted = "deleted"`; `Status.Changes []Change \`json:"changes"\``. Helpers de test `newRepo(t, files map[string]string) string` y `commitAll(t, dir, msg)` (en `package gitsvc_test`).

- [ ] **Paso 1: tests que fallan** (`desktop/internal/gitsvc/gitsvc_test.go`)

```go
package gitsvc_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/object"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

var ctx = context.Background()

// newRepo creates a repository on branch main with files committed.
func newRepo(t *testing.T, files map[string]string) string {
	t.Helper()
	dir := t.TempDir()
	if _, err := git.PlainInitWithOptions(dir, &git.PlainInitOptions{
		InitOptions: git.InitOptions{DefaultBranch: plumbing.NewBranchReferenceName("main")},
	}); err != nil {
		t.Fatal(err)
	}
	for name, body := range files {
		write(t, dir, name, body)
	}
	commitAll(t, dir, "initial")
	return dir
}

func write(t *testing.T, dir, name, body string) {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func commitAll(t *testing.T, dir, msg string) {
	t.Helper()
	repo, err := git.PlainOpen(dir)
	if err != nil {
		t.Fatal(err)
	}
	wt, err := repo.Worktree()
	if err != nil {
		t.Fatal(err)
	}
	if err := wt.AddWithOptions(&git.AddOptions{All: true}); err != nil {
		t.Fatal(err)
	}
	sig := &object.Signature{Name: "test", Email: "test@example.test", When: time.Unix(1700000000, 0)}
	if _, err := wt.Commit(msg, &git.CommitOptions{Author: sig, Committer: sig, AllowEmptyCommits: true}); err != nil {
		t.Fatal(err)
	}
}

func open(t *testing.T, dir string) *gitsvc.Service {
	t.Helper()
	s, err := gitsvc.Open(ctx, dir, gitsvc.Options{})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func filePaths(n *gitsvc.FileNode) []string {
	var out []string
	var walk func(*gitsvc.FileNode)
	walk = func(n *gitsvc.FileNode) {
		if n.Kind == gitsvc.KindFile {
			out = append(out, n.Path)
		}
		for _, c := range n.Children {
			walk(c)
		}
	}
	walk(n)
	slices.Sort(out)
	return out
}

func TestTreeHonoursGitignore(t *testing.T) {
	dir := newRepo(t, map[string]string{".gitignore": "build/\n", "src/app.go": "package app\n"})
	write(t, dir, "build/out.bin", "x")
	write(t, dir, "notes.md", "untracked\n")
	tree, err := open(t, dir).Tree(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	got := filePaths(tree)
	want := []string{".gitignore", "notes.md", "src/app.go"}
	if !slices.Equal(got, want) {
		t.Fatalf("tree = %v, want %v", got, want)
	}
}

func TestFileContentTextBinaryAndTruncated(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "hello\n", "img.bin": "\x00\x01\x02"})
	write(t, dir, "big.txt", strings.Repeat("x", 64))
	s, err := gitsvc.Open(ctx, dir, gitsvc.Options{MaxFileBytes: 16})
	if err != nil {
		t.Fatal(err)
	}
	text, err := s.FileContent(ctx, "a.txt", "")
	if err != nil || text.Content != "hello\n" || text.Binary {
		t.Fatalf("text = %+v, %v", text, err)
	}
	bin, err := s.FileContent(ctx, "img.bin", "")
	if err != nil || !bin.Binary || bin.Content != "" {
		t.Fatalf("binary = %+v, %v", bin, err)
	}
	big, err := s.FileContent(ctx, "big.txt", "")
	if err != nil || !big.Truncated || len(big.Content) != 16 {
		t.Fatalf("truncated = %+v, %v", big, err)
	}
	if _, err := s.FileContent(ctx, "missing.txt", ""); !errors.Is(err, gitsvc.ErrNotFound) {
		t.Fatalf("missing err = %v", err)
	}
}

func TestPathsOutsideTheRepoAreRejected(t *testing.T) {
	s := open(t, newRepo(t, map[string]string{"a.txt": "a"}))
	for _, p := range []string{"../x", "/etc/passwd", ".git/config", "a/../../x"} {
		if _, err := s.FileContent(ctx, p, ""); !errors.Is(err, gitsvc.ErrPathOutsideRepo) {
			t.Fatalf("%q: err = %v", p, err)
		}
	}
}

func TestDiffAgainstHead(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "one\ntwo\n"})
	write(t, dir, "a.txt", "one\nTWO\n")
	lines, err := open(t, dir).Diff(ctx, "a.txt", "", "")
	if err != nil {
		t.Fatal(err)
	}
	var kinds []string
	for _, l := range lines {
		kinds = append(kinds, l.Type+":"+l.Text)
	}
	want := []string{"ctx:one", "del:two", "add:TWO"}
	if !slices.Equal(kinds, want) {
		t.Fatalf("diff = %v, want %v", kinds, want)
	}
}

func TestStatusChanges(t *testing.T) {
	dir := newRepo(t, map[string]string{"keep.txt": "k", "edit.txt": "v1", "gone.txt": "g"})
	write(t, dir, "edit.txt", "v2")
	write(t, dir, "new.txt", "n")
	write(t, dir, "staged.txt", "s")
	if err := os.Remove(filepath.Join(dir, "gone.txt")); err != nil {
		t.Fatal(err)
	}
	repo, _ := git.PlainOpen(dir)
	wt, _ := repo.Worktree()
	if _, err := wt.Add("staged.txt"); err != nil {
		t.Fatal(err)
	}
	st, err := open(t, dir).Status(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, c := range st.Changes {
		got = append(got, c.Kind+":"+c.Path)
	}
	want := []string{"modified:edit.txt", "deleted:gone.txt", "added:new.txt", "added:staged.txt"}
	if !slices.Equal(got, want) {
		t.Fatalf("changes = %v, want %v", got, want)
	}
}

func TestStatusChangesEmptyWhenClean(t *testing.T) {
	st, err := open(t, newRepo(t, map[string]string{"a.txt": "a"})).Status(ctx)
	if err != nil || st.Changes == nil || len(st.Changes) != 0 {
		t.Fatalf("clean status = %+v, %v (changes must be [] not null)", st, err)
	}
}

func TestBranchesAndHead(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "a"})
	s := open(t, dir)
	branch, err := s.CurrentBranch(ctx)
	if err != nil || branch != "main" {
		t.Fatalf("branch = %q, %v", branch, err)
	}
	head, err := s.Head(ctx)
	if err != nil || len(head) != 40 {
		t.Fatalf("head = %q, %v", head, err)
	}
	branches, err := s.Branches(ctx)
	if err != nil || len(branches) != 1 || branches[0].Name != "main" || !branches[0].Current {
		t.Fatalf("branches = %+v, %v", branches, err)
	}
}
```

- [ ] **Paso 2: correr y ver que falla**

Run: `cd desktop && go test ./internal/gitsvc/`
Expected: FAIL de compilación en `st.Changes` (no existe). Si algún otro test de lectura falla por un bug real de `gitsvc`, arreglarlo en este corte y registrarlo como ruling.

- [ ] **Paso 3: implementar `Changes`**

En `dto.go`, dentro de `Status`:

```go
// Status is the working-tree status split the way the UI presents it.
type Status struct {
	Staged    []string `json:"staged"`
	Unstaged  []string `json:"unstaged"`
	Untracked []string `json:"untracked"`
	// Changes has one entry per path that differs from HEAD in the index or on disk.
	Changes []Change `json:"changes"`
}

// Change kinds. Mirrors frontend/src/client/types.ts GitChange.
const (
	ChangeModified = "modified"
	ChangeAdded    = "added"
	ChangeDeleted  = "deleted"
)

// Change is one path that differs from HEAD, whether staged or not.
type Change struct {
	Path string `json:"path"`
	Kind string `json:"kind"`
}
```

En `status.go`, dentro del loop y al final:

```go
	out := &Status{Staged: []string{}, Unstaged: []string{}, Untracked: []string{}, Changes: []Change{}}
	for path, fileStatus := range raw {
		if fileStatus == nil {
			continue
		}
		if kind := changeKind(fileStatus); kind != "" {
			out.Changes = append(out.Changes, Change{Path: path, Kind: kind})
		}
		// ... (el código existente de Staged/Unstaged/Untracked sigue igual)
	}
	sort.Slice(out.Changes, func(i, j int) bool { return out.Changes[i].Path < out.Changes[j].Path })
```

```go
// changeKind compares a path with HEAD: new in the index or untracked is added, removed
// from the index or the disk is deleted, anything else that differs is modified.
func changeKind(fs *git.FileStatus) string {
	switch {
	case fs.Worktree == git.Untracked || fs.Staging == git.Added:
		return ChangeAdded
	case fs.Staging == git.Deleted || fs.Worktree == git.Deleted:
		return ChangeDeleted
	case fs.Staging != git.Unmodified || fs.Worktree != git.Unmodified:
		return ChangeModified
	}
	return ""
}
```

- [ ] **Paso 4: correr**

Run: `cd desktop && go test ./internal/gitsvc/ && gofmt -l internal/gitsvc`
Expected: PASS, gofmt sin salida.

- [ ] **Paso 5: commit**

```bash
git add desktop/internal/gitsvc
git commit -m "test(desktop): cubrir las lecturas de gitsvc y sumar Status.Changes (fase 3b)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 2: `IsRepo` y `Clone` (corte 1b)

**Archivos:**
- Crear: `desktop/internal/gitsvc/clone.go`, `desktop/internal/gitsvc/clone_test.go`
- Modificar: `desktop/internal/gitsvc/service.go` (sentinels)

**Interfaces:**
- Consume: `newRepo`, `write` (Tarea 1, mismo paquete de test).
- Produce:
  - `var ErrNotRepo, ErrInvalidURL, ErrDestinationExists, ErrGitMissing, ErrCloneFailed error`
  - `func IsRepo(path string) (string, error)`: raíz del work tree (symlinks resueltos).
  - `func Clone(ctx context.Context, url, parentDir string) (string, error)`: ruta del clon.
  - `type CloneError struct { Message string }` con `Error()` y `Unwrap() error { return ErrCloneFailed }`.
  - `func RepoName(url string) string`

- [ ] **Paso 1: tests que fallan** (`desktop/internal/gitsvc/clone_test.go`)

```go
package gitsvc_test

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

func needGit(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
}

func resolved(t *testing.T, p string) string {
	t.Helper()
	r, err := filepath.EvalSymlinks(p)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestRepoName(t *testing.T) {
	cases := map[string]string{
		"https://github.com/org/app.git": "app",
		"https://github.com/org/app/":    "app",
		"git@github.com:org/app.git":     "app",
		"/local/path/app":                "app",
		"":                               "",
		"https://github.com/":            "github.com",
		"..":                             "",
	}
	for url, want := range cases {
		if got := gitsvc.RepoName(url); got != want {
			t.Errorf("RepoName(%q) = %q, want %q", url, got, want)
		}
	}
}

func TestIsRepoFindsTheRootFromASubfolder(t *testing.T) {
	dir := newRepo(t, map[string]string{"src/a.go": "package a"})
	root, err := gitsvc.IsRepo(filepath.Join(dir, "src"))
	if err != nil || root != resolved(t, dir) {
		t.Fatalf("root = %q, %v", root, err)
	}
	if _, err := gitsvc.IsRepo(t.TempDir()); !errors.Is(err, gitsvc.ErrNotRepo) {
		t.Fatalf("plain folder err = %v", err)
	}
	if _, err := gitsvc.IsRepo(filepath.Join(t.TempDir(), "nope")); !errors.Is(err, gitsvc.ErrNotRepo) {
		t.Fatalf("missing folder err = %v", err)
	}
}

func TestCloneFromALocalRemote(t *testing.T) {
	needGit(t)
	src := filepath.Join(t.TempDir(), "app")
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}
	remote := newRepoAt(t, src, map[string]string{"README.md": "hi\n"})
	parent := t.TempDir()
	dest, err := gitsvc.Clone(ctx, remote, parent)
	if err != nil {
		t.Fatal(err)
	}
	if dest != filepath.Join(parent, "app") {
		t.Fatalf("dest = %q", dest)
	}
	if b, err := os.ReadFile(filepath.Join(dest, "README.md")); err != nil || string(b) != "hi\n" {
		t.Fatalf("README = %q, %v", b, err)
	}
	if _, err := gitsvc.Clone(ctx, remote, parent); !errors.Is(err, gitsvc.ErrDestinationExists) {
		t.Fatalf("second clone err = %v", err)
	}
}

func TestCloneFailureRemovesOnlyWhatItCreated(t *testing.T) {
	needGit(t)
	parent := t.TempDir()
	missing := filepath.Join(t.TempDir(), "ghost")
	_, err := gitsvc.Clone(ctx, missing, parent)
	var ce *gitsvc.CloneError
	if !errors.Is(err, gitsvc.ErrCloneFailed) || !errors.As(err, &ce) || ce.Message == "" {
		t.Fatalf("err = %v", err)
	}
	if _, err := os.Stat(filepath.Join(parent, "ghost")); !os.IsNotExist(err) {
		t.Fatalf("partial clone left behind: %v", err)
	}
	// A pre-existing empty destination survives a failed clone.
	if err := os.Mkdir(filepath.Join(parent, "ghost"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := gitsvc.Clone(ctx, missing, parent); !errors.Is(err, gitsvc.ErrCloneFailed) {
		t.Fatalf("err = %v", err)
	}
	if info, err := os.Stat(filepath.Join(parent, "ghost")); err != nil || !info.IsDir() {
		t.Fatalf("pre-existing folder removed: %v", err)
	}
}

func TestCloneWithoutGit(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	if _, err := gitsvc.Clone(ctx, "https://example.test/app.git", t.TempDir()); !errors.Is(err, gitsvc.ErrGitMissing) {
		t.Fatalf("err = %v", err)
	}
}

func TestCloneRejectsAURLWithoutAName(t *testing.T) {
	if _, err := gitsvc.Clone(ctx, "", t.TempDir()); !errors.Is(err, gitsvc.ErrInvalidURL) {
		t.Fatalf("err = %v", err)
	}
}
```

Agregar en `gitsvc_test.go` un helper para crear el remoto en una ruta dada (así el nombre es `app`), y hacer que `newRepo` lo use:

```go
func newRepoAt(t *testing.T, dir string, files map[string]string) string {
	t.Helper()
	if _, err := git.PlainInitWithOptions(dir, &git.PlainInitOptions{
		InitOptions: git.InitOptions{DefaultBranch: plumbing.NewBranchReferenceName("main")},
	}); err != nil {
		t.Fatal(err)
	}
	for name, body := range files {
		write(t, dir, name, body)
	}
	commitAll(t, dir, "initial")
	return dir
}

func newRepo(t *testing.T, files map[string]string) string {
	t.Helper()
	return newRepoAt(t, t.TempDir(), files)
}
```

- [ ] **Paso 2: correr y ver que falla**

Run: `cd desktop && go test ./internal/gitsvc/`
Expected: FAIL de compilación (`RepoName`, `IsRepo`, `Clone`, `CloneError` y los errores no existen).

- [ ] **Paso 3: implementar**

En `service.go`, sumar al bloque de sentinels:

```go
	// ErrNotRepo is returned when a folder is not inside a git work tree.
	ErrNotRepo = errors.New("gitsvc: not a git repository")
	// ErrInvalidURL is returned when no folder name can be derived from a clone URL.
	ErrInvalidURL = errors.New("gitsvc: invalid repository url")
	// ErrDestinationExists is returned when the clone destination exists and is not empty.
	ErrDestinationExists = errors.New("gitsvc: destination exists and is not empty")
	// ErrGitMissing is returned when no git executable is on PATH.
	ErrGitMissing = errors.New("gitsvc: git is not installed")
	// ErrCloneFailed wraps a failed git clone; see CloneError for git's message.
	ErrCloneFailed = errors.New("gitsvc: clone failed")
```

`desktop/internal/gitsvc/clone.go`:

```go
package gitsvc

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/go-git/go-git/v5"
)

// CloneError carries git's own explanation of a failed clone.
type CloneError struct{ Message string }

func (e *CloneError) Error() string { return "gitsvc: clone failed: " + e.Message }
func (e *CloneError) Unwrap() error { return ErrCloneFailed }

// IsRepo returns the work tree root of the clone that contains path.
func IsRepo(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrNotRepo, err)
	}
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		abs = resolved
	} else {
		return "", fmt.Errorf("%w: %v", ErrNotRepo, err)
	}
	repo, err := git.PlainOpenWithOptions(abs, &git.PlainOpenOptions{DetectDotGit: true})
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrNotRepo, err)
	}
	wt, err := repo.Worktree()
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrNotRepo, err)
	}
	root := wt.Filesystem.Root()
	if resolved, err := filepath.EvalSymlinks(root); err == nil {
		root = resolved
	}
	return root, nil
}

// RepoName is the folder a clone of url goes into: the last path segment without .git.
func RepoName(url string) string {
	s := strings.TrimRight(strings.TrimSpace(url), "/")
	s = strings.TrimSuffix(s, ".git")
	if i := strings.LastIndexAny(s, "/:"); i >= 0 {
		s = s[i+1:]
	}
	if s == "." || s == ".." {
		return ""
	}
	return s
}

// Clone runs the system git to clone url into parentDir/<RepoName(url)> and returns that
// path. It never prompts: credentials come from what the user already configured.
func Clone(ctx context.Context, url, parentDir string) (string, error) {
	name := RepoName(url)
	if name == "" {
		return "", ErrInvalidURL
	}
	gitBin, err := exec.LookPath("git")
	if err != nil {
		return "", ErrGitMissing
	}
	dest := filepath.Join(parentDir, name)
	existed := false
	entries, err := os.ReadDir(dest)
	switch {
	case err == nil:
		existed = true
		if len(entries) > 0 {
			return "", fmt.Errorf("%w: %s", ErrDestinationExists, dest)
		}
	case !errors.Is(err, fs.ErrNotExist):
		return "", fmt.Errorf("gitsvc: clone destination: %w", err)
	}

	cmd := exec.CommandContext(ctx, gitBin, "clone", "--", url, dest)
	cmd.Env = cloneEnv(ctx, gitBin)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if !existed {
			_ = os.RemoveAll(dest)
		}
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", &CloneError{Message: lastLine(stderr.String(), err)}
	}
	return dest, nil
}

// cloneEnv disables every interactive prompt. SSH runs in batch mode unless the user
// already chose an ssh command, which keeps their setup (and agent) in charge.
func cloneEnv(ctx context.Context, gitBin string) []string {
	env := append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	if os.Getenv("GIT_SSH_COMMAND") != "" {
		return env
	}
	out, err := exec.CommandContext(ctx, gitBin, "config", "--get", "core.sshCommand").Output()
	if err == nil && strings.TrimSpace(string(out)) != "" {
		return env
	}
	return append(env, "GIT_SSH_COMMAND=ssh -o BatchMode=yes")
}

func lastLine(stderr string, runErr error) string {
	lines := strings.Split(strings.TrimSpace(stderr), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(lines[i])
		line = strings.TrimPrefix(line, "fatal: ")
		line = strings.TrimPrefix(line, "ERROR: ")
		if line != "" {
			return line
		}
	}
	return runErr.Error()
}
```

- [ ] **Paso 4: correr**

Run: `cd desktop && go test ./internal/gitsvc/ && gofmt -l internal/gitsvc`
Expected: PASS (los tests de clone corren si hay `git`), gofmt sin salida.

- [ ] **Paso 5: commit**

```bash
git add desktop/internal/gitsvc
git commit -m "feat(desktop): clonar con el git del sistema y validar carpetas de repo (fase 3b)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 3: `device_workspaces` en el store local (corte 2)

**Archivos:**
- Modificar: `desktop/internal/localstore/store.go`, `desktop/internal/localstore/sqlite.go`, `desktop/internal/localstore/sqlite_test.go`

**Interfaces:**
- Produce en `localstore.Store`:
  - `WorkspaceFolder(ctx context.Context, workspaceID string) (string, bool, error)`
  - `SetWorkspaceFolder(ctx context.Context, workspaceID, path string) error`

- [ ] **Paso 1: test que falla** (al final de `sqlite_test.go`; sumar `"database/sql"` a los imports)

```go
func TestMigrationAddsWorkspaceFolders(t *testing.T) {
	path := tempDB(t)
	// A version 3 database as fase 3a left it, with a device already created.
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		`create table device (id text primary key, name text not null, created_at text not null)`,
		`create table snapshots (workspace_id text primary key, seq integer not null, body text not null, fetched_at text not null)`,
		`create table ops (workspace_id text not null, seq integer not null, body text not null, primary key (workspace_id, seq))`,
		`create table outbox (workspace_id text not null, position integer primary key autoincrement, op_id text not null, body text not null, created_at text not null, unique (workspace_id, op_id))`,
		`create table me (id integer primary key check (id = 1), body text not null, fetched_at text not null)`,
		`create table owner (id integer primary key check (id = 1), user_id text not null)`,
		`create table schema_version (version integer primary key)`,
		`insert into schema_version (version) values (1), (2), (3)`,
		`insert into device (id, name, created_at) values ('dev-old', 'old', '2026-01-01T00:00:00Z')`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	must(t, db.Close())

	s := open(t, path)
	if d, err := s.Device(ctx); err != nil || d.ID != "dev-old" {
		t.Fatalf("device = %+v, %v", d, err)
	}
	if _, ok, err := s.WorkspaceFolder(ctx, "ws"); err != nil || ok {
		t.Fatalf("folder before link: ok=%v err=%v", ok, err)
	}
	must(t, s.SetWorkspaceFolder(ctx, "ws", "/code/app"))
	must(t, s.SetWorkspaceFolder(ctx, "ws", "/code/app-2"))
	if p, ok, err := s.WorkspaceFolder(ctx, "ws"); err != nil || !ok || p != "/code/app-2" {
		t.Fatalf("folder = %q %v %v", p, ok, err)
	}
	if _, ok, _ := s.WorkspaceFolder(ctx, "other"); ok {
		t.Fatal("another workspace got the folder")
	}
	must(t, s.Close())
	if p, ok, _ := open(t, path).WorkspaceFolder(ctx, "ws"); !ok || p != "/code/app-2" {
		t.Fatalf("folder after reopen = %q %v", p, ok)
	}
}
```

- [ ] **Paso 2: correr y ver que falla**

Run: `cd desktop && go test ./internal/localstore/`
Expected: FAIL de compilación (`WorkspaceFolder` no existe).

- [ ] **Paso 3: implementar**

`store.go`, en la interfaz `Store`:

```go
	// WorkspaceFolder is this device's clone of the workspace's repository (false when
	// none is linked). SetWorkspaceFolder links or replaces it. Local only, never synced.
	WorkspaceFolder(ctx context.Context, workspaceID string) (string, bool, error)
	SetWorkspaceFolder(ctx context.Context, workspaceID, path string) error
```

`sqlite.go`, cuarta migración:

```go
	{
		// shared/entities.md device_workspaces; workspaces are not stored locally, so no fk.
		`create table device_workspaces (device_id text not null, workspace_id text not null, local_path text not null, last_indexed_at text, primary key (device_id, workspace_id))`,
	},
```

y los métodos:

```go
func (s *SQLite) WorkspaceFolder(ctx context.Context, workspaceID string) (string, bool, error) {
	device, err := s.Device(ctx)
	if err != nil {
		return "", false, err
	}
	var path string
	err = s.db.QueryRowContext(ctx,
		`select local_path from device_workspaces where device_id = ? and workspace_id = ?`,
		device.ID, workspaceID,
	).Scan(&path)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return path, true, nil
}

func (s *SQLite) SetWorkspaceFolder(ctx context.Context, workspaceID, path string) error {
	device, err := s.Device(ctx)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx,
		`insert into device_workspaces (device_id, workspace_id, local_path) values (?, ?, ?)
		 on conflict (device_id, workspace_id) do update set local_path = excluded.local_path`,
		device.ID, workspaceID, path,
	)
	return err
}
```

- [ ] **Paso 4: correr**

Run: `cd desktop && go test ./internal/localstore/ && go build ./...`
Expected: PASS y build limpio (si otro paquete implementa `Store`, sumarle los métodos).

- [ ] **Paso 5: commit**

```bash
git add desktop/internal/localstore
git commit -m "feat(desktop): guardar la carpeta del repo por dispositivo y workspace (fase 3b)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 4: bridge de Git y carpeta (corte 3)

**Archivos:**
- Crear: `desktop/internal/bridge/git.go`, `desktop/internal/bridge/git_test.go`
- Modificar: `desktop/internal/bridge/bridge.go` (quitar stubs y `errFase3b`, workspace activo), `desktop/internal/bridge/bridge_test.go` (lista de métodos, código de `GitTree` sin carpeta), `desktop/internal/shell/bridgeshim.go` (`Methods`), `desktop/cmd/teamup/main.go` (picker), `shared/api.md`

**Interfaces:**
- Consume: `gitsvc.Open`, `IsRepo`, `Clone`, `CloneError`, errores de Tareas 1–2; `Store.WorkspaceFolder`/`SetWorkspaceFolder` (Tarea 3).
- Produce (métodos de `Bridge`, expuestos como `window.teamup.*`):
  - `WorkspaceFolder() (Folder, error)`
  - `PickWorkspaceFolder() (string, error)`
  - `OpenWorkspace(path string) (Folder, error)`
  - `CloneWorkspace(url, parentDir string) (Folder, error)`
  - `GitTree(ref) (json.RawMessage, error)`, `GitFile(path, ref)`, `GitDiff(path, from, to)`, `GitStatus()`, `GitBranches() ([]string, error)`, `GitHead() (string, error)`
  - `type Folder struct { Path string \`json:"path"\`; State string \`json:"state"\`; Branch string \`json:"branch"\` }`
  - Campo `PickFolder func() (string, error)` (campo, no método, para no aparecer en `window.teamup`).
  - Códigos: `not_linked`, `not_a_repo`, `git_missing`, `destination_exists`, `clone_failed`, `bad_request`, `not_found`.

- [ ] **Paso 1: tests que fallan** (`desktop/internal/bridge/git_test.go`)

```go
package bridge_test

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/object"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
)

func initRepo(t *testing.T, dir string) string {
	t.Helper()
	repo, err := git.PlainInitWithOptions(dir, &git.PlainInitOptions{
		InitOptions: git.InitOptions{DefaultBranch: plumbing.NewBranchReferenceName("main")},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "README.md"), []byte("hi\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	wt, _ := repo.Worktree()
	if err := wt.AddWithOptions(&git.AddOptions{All: true}); err != nil {
		t.Fatal(err)
	}
	sig := &object.Signature{Name: "test", Email: "test@example.test", When: time.Unix(1700000000, 0)}
	if _, err := wt.Commit("initial", &git.CommitOptions{Author: sig, Committer: sig}); err != nil {
		t.Fatal(err)
	}
	r, _ := filepath.EvalSymlinks(dir)
	return r
}

// gitBridge is a signed-in bridge with workspace "ws" active.
func gitBridge(t *testing.T) *bridge.Bridge {
	t.Helper()
	b, _ := signedInBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	return b
}

func TestWorkspaceFolderLifecycle(t *testing.T) {
	b := gitBridge(t)
	if f, err := b.WorkspaceFolder(); err != nil || f.State != "none" || f.Branch != "" {
		t.Fatalf("before link = %+v, %v", f, err)
	}
	_, err := b.GitTree("")
	assertCode(t, err, "not_linked")

	_, err = b.OpenWorkspace(t.TempDir())
	assertCode(t, err, "not_a_repo")

	root := initRepo(t, t.TempDir())
	f, err := b.OpenWorkspace(filepath.Join(root, "src"))
	if err != nil || f.State != "linked" || f.Path != root || f.Branch != "main" {
		t.Fatalf("linked = %+v, %v (a subfolder links the repository root)", f, err)
	}
	tree, err := b.GitTree("")
	if err != nil || !strings.Contains(string(tree), `"README.md"`) {
		t.Fatalf("tree = %s, %v", tree, err)
	}
	status, err := b.GitStatus()
	if err != nil || !strings.Contains(string(status), `"changes":[]`) {
		t.Fatalf("status = %s, %v", status, err)
	}
	file, err := b.GitFile("README.md", "")
	var content struct{ Content string }
	if err != nil || json.Unmarshal(file, &content) != nil || content.Content != "hi\n" {
		t.Fatalf("file = %s, %v", file, err)
	}
	_, err = b.GitFile("../outside", "")
	assertCode(t, err, "bad_request")
	_, err = b.GitFile("nope.txt", "")
	assertCode(t, err, "not_found")
	if branches, err := b.GitBranches(); err != nil || len(branches) != 1 || branches[0] != "main" {
		t.Fatalf("branches = %v, %v", branches, err)
	}
	if head, err := b.GitHead(); err != nil || len(head) != 40 {
		t.Fatalf("head = %q, %v", head, err)
	}

	// The folder disappears while the app is open.
	if err := os.Rename(root, root+"-moved"); err != nil {
		t.Fatal(err)
	}
	if f, err := b.WorkspaceFolder(); err != nil || f.State != "missing" || f.Path != root {
		t.Fatalf("after move = %+v, %v", f, err)
	}
	_, err = b.GitTree("")
	assertCode(t, err, "not_linked")
}

func TestCloneWorkspace(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	b := gitBridge(t)
	remote := initRepo(t, filepath.Join(t.TempDir(), "app"))
	parent := t.TempDir()
	f, err := b.CloneWorkspace(remote, parent)
	want, _ := filepath.EvalSymlinks(filepath.Join(parent, "app"))
	if err != nil || f.State != "linked" || f.Path != want {
		t.Fatalf("clone = %+v, %v", f, err)
	}
	_, err = b.CloneWorkspace(remote, parent)
	assertCode(t, err, "destination_exists")
	_, err = b.CloneWorkspace(filepath.Join(t.TempDir(), "ghost"), t.TempDir())
	assertCode(t, err, "clone_failed")
	_, err = b.CloneWorkspace("", parent)
	assertCode(t, err, "bad_request")
}

func TestPickWorkspaceFolder(t *testing.T) {
	b := gitBridge(t)
	b.PickFolder = func() (string, error) { return "", nil }
	if p, err := b.PickWorkspaceFolder(); err != nil || p != "" {
		t.Fatalf("cancelled = %q, %v", p, err)
	}
	b.PickFolder = func() (string, error) { return "/code/app", nil }
	if p, err := b.PickWorkspaceFolder(); err != nil || p != "/code/app" {
		t.Fatalf("picked = %q, %v", p, err)
	}
}

func TestGitWithoutAnActiveWorkspace(t *testing.T) {
	b, _ := signedInBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	if f, err := b.WorkspaceFolder(); err != nil || f.State != "none" {
		t.Fatalf("folder = %+v, %v", f, err)
	}
	_, err := b.OpenWorkspace(t.TempDir())
	assertCode(t, err, "bad_request")
}
```

En `bridge_test.go`:
- `TestMethodSetMatchesBridgeApi`: la lista `want` pasa a
  `"AcceptInvitation", "CloneWorkspace", "CreateAgent", "CreateInvitation", "GitBranches", "GitDiff", "GitFile", "GitHead", "GitStatus", "GitTree", "ListAgents", "ListMembers", "Mutate", "OpenWorkspace", "PickWorkspaceFolder", "PublishPresence", "Resume", "Session", "SignIn", "SignOut", "Snapshot", "Typing", "WorkspaceFolder"`.
- `TestErrorsCarryApiCodes`: `b.GitTree("")` sin workspace activo ahora da `not_linked` (cambiar `"not_found"` por `"not_linked"`).

- [ ] **Paso 2: correr y ver que falla**

Run: `cd desktop && go test ./internal/bridge/`
Expected: FAIL de compilación (`WorkspaceFolder`, `CloneWorkspace`, `PickFolder`, `Folder` no existen).

- [ ] **Paso 3: implementar**

En `bridge.go`:
- Borrar `errFase3b` y las 8 funciones stub (`GitTree` … `PickWorkspaceFolder`).
- En `Bridge`, sumar:

```go
	// PickFolder opens the system folder dialog; main wires it to Wails. It is a field,
	// not a method, so it is not bound on window.teamup.
	PickFolder func() (string, error)

	gitMu  sync.Mutex
	active string // workspace the frontend last loaded a snapshot for
	git    *gitsvc.Service
	gitFor string // path git was opened from
```

- En `Snapshot`, antes de devolver con éxito: `b.setActive(workspaceID)`.

`desktop/internal/bridge/git.go`:

```go
package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

const cloneTimeout = 15 * time.Minute

// Folder is the answer to WorkspaceFolder: where this device's clone of the active
// workspace lives, and whether it is still there.
type Folder struct {
	Path   string `json:"path"`
	State  string `json:"state"` // none | linked | missing
	Branch string `json:"branch"`
}

var errNotLinked = &Error{Code: "not_linked", Message: "no folder is linked to this workspace"}

func (b *Bridge) setActive(workspaceID string) {
	b.gitMu.Lock()
	defer b.gitMu.Unlock()
	if b.active != workspaceID {
		b.active, b.git, b.gitFor = workspaceID, nil, ""
	}
}

// linked opens (or reuses) the active workspace's clone. svc is nil unless the folder
// is linked and still a repository.
func (b *Bridge) linked(ctx context.Context) (Folder, *gitsvc.Service, error) {
	b.gitMu.Lock()
	id := b.active
	b.gitMu.Unlock()
	if id == "" {
		return Folder{State: "none"}, nil, nil
	}
	path, ok, err := b.store.WorkspaceFolder(ctx, id)
	if err != nil {
		return Folder{}, nil, err
	}
	if !ok {
		return Folder{State: "none"}, nil, nil
	}
	if _, err := os.Stat(path); err != nil {
		return Folder{Path: path, State: "missing"}, nil, nil
	}
	b.gitMu.Lock()
	svc := b.git
	if svc == nil || b.gitFor != path {
		svc = nil
	}
	b.gitMu.Unlock()
	if svc == nil {
		opened, err := gitsvc.Open(ctx, path, gitsvc.Options{})
		if err != nil {
			return Folder{Path: path, State: "missing"}, nil, nil
		}
		b.gitMu.Lock()
		if b.active == id {
			b.git, b.gitFor = opened, path
		}
		b.gitMu.Unlock()
		svc = opened
	}
	branch, _ := svc.CurrentBranch(ctx)
	return Folder{Path: path, State: "linked", Branch: branch}, svc, nil
}

func (b *Bridge) WorkspaceFolder() (Folder, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	f, _, err := b.linked(ctx)
	return f, toError(err)
}

func (b *Bridge) PickWorkspaceFolder() (string, error) {
	if b.PickFolder == nil {
		return "", &Error{Code: "internal", Message: "the folder dialog is not available"}
	}
	path, err := b.PickFolder()
	if err != nil {
		return "", &Error{Code: "internal", Message: "the folder dialog failed"}
	}
	return path, nil
}

func (b *Bridge) OpenWorkspace(path string) (Folder, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return b.link(ctx, path)
}

func (b *Bridge) CloneWorkspace(url, parentDir string) (Folder, error) {
	if b.activeID() == "" {
		return Folder{}, &Error{Code: "bad_request", Message: "no workspace is open"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), cloneTimeout)
	defer cancel()
	dest, err := gitsvc.Clone(ctx, url, parentDir)
	if err != nil {
		return Folder{}, gitError(err)
	}
	return b.link(ctx, dest)
}

func (b *Bridge) link(ctx context.Context, path string) (Folder, error) {
	id := b.activeID()
	if id == "" {
		return Folder{}, &Error{Code: "bad_request", Message: "no workspace is open"}
	}
	root, err := gitsvc.IsRepo(path)
	if err != nil {
		return Folder{}, gitError(err)
	}
	if err := b.store.SetWorkspaceFolder(ctx, id, root); err != nil {
		return Folder{}, toError(err)
	}
	b.gitMu.Lock()
	b.git, b.gitFor = nil, ""
	b.gitMu.Unlock()
	f, _, err := b.linked(ctx)
	return f, toError(err)
}

func (b *Bridge) activeID() string {
	b.gitMu.Lock()
	defer b.gitMu.Unlock()
	return b.active
}

// read runs fn on the linked clone and marshals its result.
func read[T any](b *Bridge, fn func(context.Context, *gitsvc.Service) (T, error)) (T, error) {
	var zero T
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	f, svc, err := b.linked(ctx)
	if err != nil {
		return zero, toError(err)
	}
	if f.State != "linked" {
		return zero, errNotLinked
	}
	out, err := fn(ctx, svc)
	if err != nil {
		return zero, gitError(err)
	}
	return out, nil
}

func marshal(v any, err error) (json.RawMessage, error) {
	if err != nil {
		return nil, err
	}
	return json.Marshal(v)
}

func (b *Bridge) GitTree(ref string) (json.RawMessage, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (json.RawMessage, error) {
		return marshal(s.Tree(ctx, ref))
	})
}

func (b *Bridge) GitFile(path, ref string) (json.RawMessage, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (json.RawMessage, error) {
		return marshal(s.FileContent(ctx, path, ref))
	})
}

func (b *Bridge) GitDiff(path, from, to string) (json.RawMessage, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (json.RawMessage, error) {
		return marshal(s.Diff(ctx, path, from, to))
	})
}

func (b *Bridge) GitStatus() (json.RawMessage, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (json.RawMessage, error) {
		return marshal(s.Status(ctx))
	})
}

func (b *Bridge) GitBranches() ([]string, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) ([]string, error) {
		branches, err := s.Branches(ctx)
		if err != nil {
			return nil, err
		}
		names := make([]string, 0, len(branches))
		for _, br := range branches {
			names = append(names, br.Name)
		}
		return names, nil
	})
}

func (b *Bridge) GitHead() (string, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (string, error) {
		return s.Head(ctx)
	})
}

// gitError maps gitsvc failures onto the bridge's Git codes. Only git's own clone message
// reaches the page; other local details stay out of it.
func gitError(err error) error {
	var ce *gitsvc.CloneError
	switch {
	case errors.As(err, &ce):
		return &Error{Code: "clone_failed", Message: ce.Message}
	case errors.Is(err, gitsvc.ErrNotRepo):
		return &Error{Code: "not_a_repo", Message: "that folder is not a git repository"}
	case errors.Is(err, gitsvc.ErrGitMissing):
		return &Error{Code: "git_missing", Message: "git is not installed"}
	case errors.Is(err, gitsvc.ErrDestinationExists):
		return &Error{Code: "destination_exists", Message: "the destination folder exists and is not empty"}
	case errors.Is(err, gitsvc.ErrInvalidURL):
		return &Error{Code: "bad_request", Message: "that is not a repository url"}
	case errors.Is(err, gitsvc.ErrPathOutsideRepo), errors.Is(err, gitsvc.ErrNotDirectory), errors.Is(err, gitsvc.ErrBinaryFile):
		return &Error{Code: "bad_request", Message: "invalid path"}
	case errors.Is(err, gitsvc.ErrNotFound):
		return &Error{Code: "not_found", Message: "not found"}
	}
	return toError(err)
}
```

`bridgeshim.go`, `Methods`: sumar `"WorkspaceFolder"` y `"CloneWorkspace"` después de `"PickWorkspaceFolder"`.

`cmd/teamup/main.go`, después de `em.app = app`:

```go
	br.PickFolder = func() (string, error) {
		return app.Dialog.OpenFile().
			CanChooseFiles(false).
			CanChooseDirectories(true).
			CanCreateDirectories(true).
			SetTitle("Choose a folder").
			PromptForSingleSelection()
	}
```

`shared/api.md`, sección "Local-first client contract": reemplazar `git?: GitPort` por `git: GitPort` y agregar, después del bloque del puerto:

````markdown
Git is desktop only: the desktop reads the device's own clone; `HttpClient` rejects every
`git` call with "Project is available in the desktop app".

```ts
type WorkspaceFolder = { path: string; state: 'none' | 'linked' | 'missing'; branch: string }
type GitChange = { path: string; kind: 'modified' | 'added' | 'deleted' }

interface GitPort {
  tree(ref?: string): Promise<FileNode>
  file(path: string, ref?: string): Promise<GitFile>
  diff(path: string, from?: string, to?: string): Promise<DiffLine[]>
  status(): Promise<{ staged: string[]; unstaged: string[]; untracked: string[]; changes: GitChange[] }>
  branches(): Promise<string[]>
  head(): Promise<string>
  folder(): Promise<WorkspaceFolder>           // the active workspace's link on this device
  pickFolder(): Promise<string>                // system dialog; '' when cancelled
  link(path: string): Promise<WorkspaceFolder> // any folder inside a clone links its root
  clone(url: string, parentDir: string): Promise<WorkspaceFolder> // system git, no prompts
}
```

The link lives in the local `device_workspaces` table and never reaches the server. The
bridge answers Git calls for the workspace whose snapshot the frontend loaded last. Bridge
error codes: `not_linked` (no folder, or it is missing), `not_a_repo`, `git_missing`,
`destination_exists`, `clone_failed` (message is git's), `bad_request`, `not_found`.
````

- [ ] **Paso 4: correr**

Run: `cd desktop && go test ./... && gofmt -l internal cmd && go build ./...`
Expected: PASS, gofmt sin salida.

- [ ] **Paso 5: commit**

```bash
git add desktop shared/api.md
git commit -m "feat(desktop): bridge de Git sobre el clon vinculado y selector de carpeta (fase 3b)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 5: frontend, puerto, estado de carpeta y pantalla de vincular (corte 4)

**Archivos:**
- Crear: `frontend/src/views/LinkRepo.tsx`, `frontend/src/views/Project.test.tsx`, `frontend/src/client/bridgeClient.test.ts`
- Modificar: `frontend/src/client/types.ts`, `bridgeClient.ts`, `httpClient.ts`, `frontend/src/test/fakeClient.ts`, `frontend/src/store/workspace.tsx`, `frontend/src/views/Project.tsx`, `frontend/src/index.css`

**Interfaces:**
- Consume: métodos del bridge de la Tarea 4 (`WorkspaceFolder`, `PickWorkspaceFolder`, `OpenWorkspace`, `CloneWorkspace`) y sus códigos de error.
- Produce:
  - `types.ts`: `WorkspaceFolder`, `GitChange`, `GitStatus.changes`, `GitPort.folder/pickFolder/link/clone`.
  - `bridgeClient.ts`: `export function bridgeError(err: unknown): unknown` (convierte `err.cause = {code, message}` en `ApiError`).
  - Store (`Domain`): `gitFolder: FolderState`, `reloadGit(): void`, `pickFolder(): Promise<string>`, `linkFolder(path): Promise<void>`, `cloneRepo(url, parentDir): Promise<void>`. `type FolderState = { status: 'loading' } | { status: 'ready'; folder: WorkspaceFolder } | { status: 'error'; message: string }` exportado desde `store/workspace.tsx`.

- [ ] **Paso 1: tests que fallan**

`frontend/src/client/bridgeClient.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { bridgeError } from './bridgeClient'
import { ApiError } from './types'

describe('bridgeError', () => {
  it('turns a Wails rejection with a {code, message} cause into an ApiError', () => {
    const err = bridgeError(Object.assign(new Error('x'), { cause: { code: 'not_a_repo', message: 'nope' } }))
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ code: 'not_a_repo', message: 'nope' })
  })

  it('accepts the cause as a JSON string', () => {
    const err = bridgeError(Object.assign(new Error('x'), { cause: '{"code":"clone_failed","message":"Repository not found."}' }))
    expect(err).toMatchObject({ code: 'clone_failed', message: 'Repository not found.' })
  })

  it('leaves anything else alone', () => {
    const original = new Error('plain')
    expect(bridgeError(original)).toBe(original)
  })
})
```

`frontend/src/views/Project.test.tsx`:

```tsx
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../client/types'
import { bootWorkspace, freshClient } from '../test/boot'
import type { FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function project() {
  const { Project } = await import('./Project')
  return <Project />
}

/** Boots with the fake client prepared by `prepare` before the provider mounts. */
async function bootWith(prepare: (client: FakeClient) => void) {
  const client = await freshClient()
  prepare(client)
  return bootWorkspace({}, project, { client })
}

describe('Project link screen', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the link screen and loads no tree when no folder is linked', async () => {
    const { client } = await bootWith((c) => c.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' }))
    expect(await screen.findByText('Link this workspace to your local repository')).toBeTruthy()
    expect(client.git.tree).not.toHaveBeenCalled()
  })

  it('links an existing folder picked in the dialog and then loads the tree', async () => {
    const { client } = await bootWith((c) => {
      c.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' })
      c.git.pickFolder.mockResolvedValue('/code/app')
    })
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Use an existing folder' })))
    expect(client.git.link).toHaveBeenCalledWith('/code/app')
    await waitFor(() => expect(client.git.tree).toHaveBeenCalled())
    expect(screen.queryByText('Link this workspace to your local repository')).toBeNull()
  })

  it('does nothing when the dialog is cancelled', async () => {
    const { client } = await bootWith((c) => c.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' }))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Use an existing folder' })))
    expect(client.git.link).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('explains a folder that is not a repository', async () => {
    await bootWith((c) => {
      c.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' })
      c.git.pickFolder.mockResolvedValue('/tmp/plain')
      c.git.link.mockRejectedValue(new ApiError('not_a_repo', 'that folder is not a git repository'))
    })
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Use an existing folder' })))
    expect((await screen.findByRole('alert')).textContent).toContain('That folder is not a git repository.')
  })

  it('clones the typed URL into the picked folder', async () => {
    const { client } = await bootWith((c) => {
      c.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' })
      c.git.pickFolder.mockResolvedValue('/code')
    })
    const choose = await screen.findByRole('button', { name: 'Choose where to clone…' })
    expect(choose).toHaveProperty('disabled', true)
    fireEvent.change(screen.getByPlaceholderText('https://github.com/org/repo.git'), { target: { value: ' https://github.com/org/app.git ' } })
    await act(async () => fireEvent.click(choose))
    expect(client.git.clone).toHaveBeenCalledWith('https://github.com/org/app.git', '/code')
    await waitFor(() => expect(client.git.tree).toHaveBeenCalled())
  })

  it('shows why a clone failed', async () => {
    await bootWith((c) => {
      c.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' })
      c.git.pickFolder.mockResolvedValue('/code')
      c.git.clone
        .mockRejectedValueOnce(new ApiError('git_missing', 'git is not installed'))
        .mockRejectedValueOnce(new ApiError('clone_failed', 'Repository not found.'))
    })
    fireEvent.change(await screen.findByPlaceholderText('https://github.com/org/repo.git'), { target: { value: 'https://github.com/org/app.git' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Choose where to clone…' })))
    expect((await screen.findByRole('alert')).textContent).toContain('Install Git to clone from teamup.')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Choose where to clone…' })))
    expect((await screen.findByRole('alert')).textContent).toContain('Repository not found.')
  })

  it('says when the linked folder is missing', async () => {
    await bootWith((c) => c.git.folder.mockResolvedValue({ path: '/code/app', state: 'missing', branch: '' }))
    expect(await screen.findByText('The linked folder is missing.')).toBeTruthy()
  })
})
```

`bootWorkspace` hoy crea su propio `FakeClient`. Extenderlo con `opts.client?: FakeClient`: si viene, usarlo en vez de llamar `freshClient()` (y no resetear módulos otra vez). En `frontend/src/test/boot.tsx`:

```tsx
export async function bootWorkspace(
  overrides: Partial<SnapshotDTO> = {},
  child?: ReactNode | (() => Promise<ReactNode>),
  opts: { role?: OrgRole; memberId?: string; client?: FakeClient } = {},
) {
  const client = opts.client ?? (await freshClient())
  // ... resto igual
```

`frontend/src/test/fakeClient.ts`, dentro de `git`:

```ts
    status: vi.fn(async (): Promise<GitStatus> => ({ staged: [], unstaged: [], untracked: [], changes: [] })),
    folder: vi.fn(async (): Promise<WorkspaceFolder> => ({ path: '/repo', state: 'linked', branch: 'main' })),
    pickFolder: vi.fn(async (): Promise<string> => ''),
    link: vi.fn(async (path: string): Promise<WorkspaceFolder> => ({ path, state: 'linked', branch: 'main' })),
    clone: vi.fn(async (_url: string, parentDir: string): Promise<WorkspaceFolder> => ({ path: `${parentDir}/app`, state: 'linked', branch: 'main' })),
```

(importar `WorkspaceFolder` de `../client/types`).

- [ ] **Paso 2: correr y ver que falla**

Run: `cd frontend && npx vitest run src/client/bridgeClient.test.ts src/views/Project.test.tsx`
Expected: FAIL (tipos y textos nuevos no existen).

- [ ] **Paso 3: implementar el cliente**

`types.ts`:

```ts
export type GitChange = { path: string; kind: 'modified' | 'added' | 'deleted' }

export type GitStatus = {
  staged: string[]
  unstaged: string[]
  untracked: string[]
  changes: GitChange[]
}

/** This device's link between the active workspace and a local clone. */
export type WorkspaceFolder = { path: string; state: 'none' | 'linked' | 'missing'; branch: string }
```

y en `GitPort`:

```ts
  folder(): Promise<WorkspaceFolder>
  /** System folder dialog; '' when cancelled. */
  pickFolder(): Promise<string>
  /** Any folder inside a clone links the clone's root. */
  link(path: string): Promise<WorkspaceFolder>
  /** Clones with the system git into parentDir/<repo name>, then links it. */
  clone(url: string, parentDir: string): Promise<WorkspaceFolder>
```

`bridgeClient.ts`: en `BridgeApi`, `OpenWorkspace(path: string): Promise<WorkspaceFolder>`, sumar `WorkspaceFolder(): Promise<WorkspaceFolder>` y `CloneWorkspace(url: string, parentDir: string): Promise<WorkspaceFolder>`. Agregar:

```ts
/** Wails rejects a failed call with the Go error's JSON as `cause`; the Git screens need
 * its code, so turn it into an ApiError. */
export function bridgeError(err: unknown): unknown {
  let cause = (err as { cause?: unknown } | null)?.cause
  if (typeof cause === 'string') {
    try {
      cause = JSON.parse(cause)
    } catch {
      return err
    }
  }
  if (cause && typeof cause === 'object' && 'code' in cause && 'message' in cause) {
    return new ApiError(String(cause.code), String(cause.message))
  }
  return err
}

function viaBridge<T>(p: Promise<T>): Promise<T> {
  return p.catch((err) => {
    throw bridgeError(err)
  })
}
```

y el `git` del `BridgeClient`:

```ts
  readonly git: GitPort = {
    tree: (ref = '') => viaBridge(this.api.GitTree(ref)),
    file: (path, ref = '') => viaBridge(this.api.GitFile(path, ref)),
    diff: (path, from = '', to = '') => viaBridge(this.api.GitDiff(path, from, to)),
    status: () => viaBridge(this.api.GitStatus()),
    branches: () => viaBridge(this.api.GitBranches()),
    head: () => viaBridge(this.api.GitHead()),
    folder: () => viaBridge(this.api.WorkspaceFolder()),
    pickFolder: () => viaBridge(this.api.PickWorkspaceFolder()),
    link: (path) => viaBridge(this.api.OpenWorkspace(path)),
    clone: (url, parentDir) => viaBridge(this.api.CloneWorkspace(url, parentDir)),
  }
```

`httpClient.ts`: reemplazar el bloque git (y borrar `gitPath`):

```ts
  // --- git ------------------------------------------------------------------

  /** Git is desktop only (shared/api.md): a browser has no clone to read. */
  readonly git: GitPort = {
    tree: desktopOnly,
    file: desktopOnly,
    diff: desktopOnly,
    status: desktopOnly,
    branches: desktopOnly,
    head: desktopOnly,
    folder: desktopOnly,
    pickFolder: desktopOnly,
    link: desktopOnly,
    clone: desktopOnly,
  }
```

con, a nivel de módulo:

```ts
function desktopOnly(): Promise<never> {
  return Promise.reject(new ApiError('desktop_only', 'Project is available in the desktop app'))
}
```

(quitar los imports de tipos git que queden sin uso).

- [ ] **Paso 4: implementar el store**

En `workspace.tsx`:

```ts
export type FolderState =
  | { status: 'loading' }
  | { status: 'ready'; folder: WorkspaceFolder }
  | { status: 'error'; message: string }
```

- Estado: `const [gitFolder, setGitFolder] = useState<FolderState>({ status: 'loading' })`.
- `reloadGitTree`: en el `catch`, si `err instanceof ApiError && err.code === 'not_linked'`, llamar `markMissing()` en vez de poner error:

```ts
  const markMissing = useCallback(() => {
    setGitFolder((prev) =>
      prev.status === 'ready' ? { status: 'ready', folder: { ...prev.folder, state: 'missing', branch: '' } } : prev,
    )
  }, [])
```

- `reloadGit` (reemplaza la llamada `reloadGitTree()` del arranque):

```ts
  const filePathRef = useRef<string | null>(null)
  filePathRef.current = ui.filePath

  const reloadGit = useCallback(() => {
    client.git
      .folder()
      .then((folder) => {
        if (cancelledRef.current) return
        setGitFolder({ status: 'ready', folder })
        if (folder.state !== 'linked') return
        reloadGitTree()
        if (filePathRef.current) reloadGitFile(filePathRef.current)
      })
      .catch((err) => {
        if (cancelledRef.current) return
        setGitFolder({ status: 'error', message: err instanceof Error && err.message ? err.message : 'Could not read the linked folder' })
      })
  }, [reloadGitTree, reloadGitFile])
```

(Si `ui` no está declarado antes de este punto, declarar `filePathRef` donde `ui` ya exista y asignarlo en un `useEffect`.) En el arranque, cambiar `reloadGitTree()` por `reloadGit()` y ajustar la lista de dependencias de `startBoot`.

- Acciones para la pantalla de vincular (identidad estable con `useStableCallback`):

```ts
  const pickFolder = useStableCallback(() => client.git.pickFolder())
  const applyFolder = (folder: WorkspaceFolder) => {
    setGitFolder({ status: 'ready', folder })
    setGitFiles({})
    if (folder.state === 'linked') reloadGitTree()
  }
  const linkFolder = useStableCallback(async (path: string) => applyFolder(await client.git.link(path)))
  const cloneRepo = useStableCallback(async (url: string, parentDir: string) => applyFolder(await client.git.clone(url, parentDir)))
```

- Sumar `gitFolder`, `reloadGit`, `pickFolder`, `linkFolder`, `cloneRepo` a `Store`, al `Pick` de `Domain`, al `domainValue` y a sus dependencias.

- [ ] **Paso 5: implementar la UI**

`frontend/src/views/LinkRepo.tsx`:

```tsx
import { useState } from 'react'
import { ApiError } from '../client/types'
import { useDomain } from '../store/workspace'

const COPY: Record<string, string> = {
  not_a_repo: 'That folder is not a git repository.',
  git_missing: 'Install Git to clone from teamup.',
  destination_exists: 'A folder with that name already exists there and is not empty.',
}

function explain(err: unknown): string {
  if (err instanceof ApiError) return COPY[err.code] ?? err.message
  return err instanceof Error && err.message ? err.message : 'That did not work.'
}

/** Links the active workspace to a clone on this device: clone it, or pick a folder. */
export function LinkRepo({ missing, onCancel }: { missing: boolean; onCancel?: () => void }) {
  const { pickFolder, linkFolder, cloneRepo } = useDomain()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState<'clone' | 'link' | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(kind: 'clone' | 'link') {
    setError(null)
    const picked = await pickFolder().catch((err) => {
      setError(explain(err))
      return ''
    })
    if (!picked) return
    setBusy(kind)
    try {
      if (kind === 'clone') await cloneRepo(url.trim(), picked)
      else await linkFolder(picked)
      onCancel?.()
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="link-repo">
      <h1>Link this workspace to your local repository</h1>
      {missing && <p className="mute">The linked folder is missing.</p>}
      <section>
        <h2>Clone a repository</h2>
        <input
          placeholder="https://github.com/org/repo.git"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={busy !== null}
        />
        <button className="btn primary" type="button" disabled={!url.trim() || busy !== null} onClick={() => void run('clone')}>
          {busy === 'clone' ? 'Cloning…' : 'Choose where to clone…'}
        </button>
      </section>
      <section>
        <h2>Already cloned it?</h2>
        <button className="btn" type="button" disabled={busy !== null} onClick={() => void run('link')}>
          Use an existing folder
        </button>
      </section>
      {error && (
        <p className="link-error" role="alert">
          {error}
        </p>
      )}
      {onCancel && (
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  )
}
```

Nota: el test "clones the typed URL" busca el botón por nombre `Choose where to clone…`; mientras clona el texto cambia a `Cloning…`, así que el test hace click una sola vez.

`Project.tsx`: al principio del componente:

```tsx
  const { gitFolder, reloadGit } = useDomain()
  const [relinking, setRelinking] = useState(false)

  if (gitFolder.status === 'loading') {
    return <div className="tree-state" role="status">Loading…</div>
  }
  if (gitFolder.status === 'error') {
    return (
      <div className="tree-state" role="alert">
        <p>{gitFolder.message}</p>
        <button className="btn primary" type="button" onClick={reloadGit}>Retry</button>
      </div>
    )
  }
  if (relinking || gitFolder.folder.state !== 'linked') {
    return (
      <LinkRepo
        missing={gitFolder.folder.state === 'missing'}
        onCancel={relinking ? () => setRelinking(false) : undefined}
      />
    )
  }
```

(Los hooks existentes de `Project` van antes de estos `return`; `useDomain` e `import { LinkRepo } from './LinkRepo'` se suman. El botón "Change folder" que pone `setRelinking(true)` se agrega en la Tarea 6.)

`index.css`: estilos mínimos para `.link-repo` (columna centrada, `max-width: 480px`, `gap: 16px`, input a ancho completo) y `.link-error` (color `var(--danger, #c0392b)`).

- [ ] **Paso 6: correr**

Run: `cd frontend && npx tsc -b && npm test -- --run`
Expected: PASS (los tests existentes de git en `workspace.test.tsx` siguen pasando porque el `FakeClient` devuelve una carpeta vinculada por defecto).

- [ ] **Paso 7: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): vincular el workspace a un clon local desde Project (fase 3b)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 6: marcas de status, borrados, rama y refresco (corte 5)

**Archivos:**
- Modificar: `frontend/src/store/workspace.tsx`, `frontend/src/views/Project.tsx`, `frontend/src/views/Project.test.tsx`, `frontend/src/index.css`

**Interfaces:**
- Consume: `FolderState`, `reloadGit`, `GitChange` (Tarea 5).
- Produce (Store/`Domain`): `gitChanges: GitChange[]`. `reloadGit` también recarga el status. Los archivos con `kind: 'deleted'` se cargan solo con `diff`.

- [ ] **Paso 1: tests que fallan** (sumar a `Project.test.tsx`)

```tsx
const tree = {
  name: '',
  path: '',
  kind: 'dir' as const,
  children: [
    { name: 'src', path: 'src', kind: 'dir' as const, children: [
      { name: 'a.ts', path: 'src/a.ts', kind: 'file' as const },
      { name: 'b.ts', path: 'src/b.ts', kind: 'file' as const },
      { name: 'c.ts', path: 'src/c.ts', kind: 'file' as const },
    ] },
  ],
}

describe('Project with a linked folder', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function linked(c: FakeClient) {
    c.git.folder.mockResolvedValue({ path: '/code/app', state: 'linked', branch: 'feature-x' })
    c.git.tree.mockResolvedValue(tree)
    c.git.status.mockResolvedValue({
      staged: [],
      unstaged: [],
      untracked: [],
      changes: [
        { path: 'old.ts', kind: 'deleted' },
        { path: 'src/a.ts', kind: 'modified' },
        { path: 'src/b.ts', kind: 'added' },
      ],
    })
  }

  it('marks changed files and lists deleted ones', async () => {
    await bootWith(linked)
    const a = await screen.findByRole('button', { name: /a\.ts/ })
    expect(a.textContent).toContain('M')
    expect(screen.getByRole('button', { name: /b\.ts/ }).textContent).toContain('A')
    expect(screen.getByRole('button', { name: /c\.ts/ }).textContent).toBe('c.ts')
    expect(screen.getByText('Deleted')).toBeTruthy()
    expect(screen.getByRole('button', { name: /old\.ts/ }).textContent).toContain('D')
  })

  it('opens a deleted file with its diff only', async () => {
    const { client } = await bootWith((c) => {
      linked(c)
      c.git.diff.mockResolvedValue([{ type: 'del', text: 'gone' }])
    })
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: /old\.ts/ })))
    expect(client.git.file).not.toHaveBeenCalledWith('old.ts')
    expect(await screen.findByText('gone')).toBeTruthy()
  })

  it('shows the branch and reloads on Refresh and on window focus', async () => {
    const { client } = await bootWith(linked)
    expect(await screen.findByText('feature-x')).toBeTruthy()
    const before = client.git.folder.mock.calls.length
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' })))
    await waitFor(() => expect(client.git.folder.mock.calls.length).toBe(before + 1))
    await act(async () => window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(client.git.folder.mock.calls.length).toBe(before + 2))
    expect(client.git.status.mock.calls.length).toBeGreaterThanOrEqual(3)
  })

  it('Change folder returns to the link screen, and Cancel comes back', async () => {
    await bootWith(linked)
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Change folder' })))
    expect(screen.getByText('Link this workspace to your local repository')).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })))
    expect(await screen.findByText('feature-x')).toBeTruthy()
  })

  it('a not_linked answer switches to the missing-folder screen', async () => {
    await bootWith((c) => {
      linked(c)
      c.git.tree.mockRejectedValue(new ApiError('not_linked', 'no folder is linked to this workspace'))
    })
    expect(await screen.findByText('The linked folder is missing.')).toBeTruthy()
  })
})
```

- [ ] **Paso 2: correr y ver que falla**

Run: `cd frontend && npx vitest run src/views/Project.test.tsx`
Expected: FAIL (sin marcas, sin "Deleted", sin rama, sin Refresh ni reload en foco).

- [ ] **Paso 3: implementar el store**

En `workspace.tsx`:

```ts
  const [gitChanges, setGitChanges] = useState<GitChange[]>([])
  const gitChangesRef = useRef<GitChange[]>([])
  gitChangesRef.current = gitChanges

  const reloadGitStatus = useCallback(() => {
    client.git
      .status()
      .then((s) => {
        if (!cancelledRef.current) setGitChanges(s.changes ?? [])
      })
      .catch(() => {
        if (!cancelledRef.current) setGitChanges([])
      })
  }, [])
```

- En `reloadGit`, cuando `folder.state === 'linked'`: llamar también `reloadGitStatus()`. Lo mismo en `applyFolder`.
- `reloadGitFile(path)`: si `gitChangesRef.current.some((c) => c.path === path && c.kind === 'deleted')`, pedir solo `client.git.diff(path)` y guardar `{ status: 'ready', content: '', deleted: true, diff }`. Sumar `deleted?: boolean` a la variante `ready` de `GitFileEntry` en `selectors.ts` y pasarlo a `ProjectFile` como `deleted` (tipo en `types.ts`).
- Recargar al recuperar el foco:

```ts
  useEffect(() => {
    if (boot.status !== 'ready') return
    const onFocus = () => reloadGit()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [boot.status, reloadGit])
```

- Exponer `gitChanges` en `Store`/`Domain`/`domainValue`.

- [ ] **Paso 4: implementar la UI**

En `Project.tsx`:
- Encabezado de la columna del árbol, en lugar de `<h2>Project</h2>`:

```tsx
        <div className="tree-head">
          <h2>Project</h2>
          <span className="branch" title="Current branch">{gitFolder.folder.branch}</span>
          <button className="btn" type="button" onClick={reloadGit}>Refresh</button>
          <button className="btn" type="button" onClick={() => setRelinking(true)}>Change folder</button>
        </div>
```

- Marcas: armar `const kinds = Object.fromEntries(gitChanges.map((c) => [c.path, c.kind]))` y pasarlo a `Tree`; en la hoja de archivo:

```tsx
        {node.name}
        {kinds[node.path] && <span className={`git-mark ${kinds[node.path]}`}>{MARK[kinds[node.path]]}</span>}
```

con `const MARK = { modified: 'M', added: 'A', deleted: 'D' } as const`.
- Borrados, debajo del árbol:

```tsx
        {deleted.length > 0 && (
          <div className="deleted-files">
            <h2>Deleted</h2>
            {deleted.map((c) => (
              <button key={c.path} type="button" className={filePath === c.path ? 'on' : ''} onClick={() => openFile(c.path)}>
                {c.path}
                <span className="git-mark deleted">D</span>
              </button>
            ))}
          </div>
        )}
```

con `const deleted = gitChanges.filter((c) => c.kind === 'deleted')`.
- En el panel de código, si `file.deleted`, no renderizar el `<pre className="code">` del contenido; mostrar `<p className="mute">Deleted in your working copy.</p>` y el diff.

`index.css`: `.tree-head` (flex, `gap: 8px`, `align-items: center`), `.branch` (mono, `var(--text-2)`), `.git-mark` (margen izquierdo 6px, mono, 11px), `.git-mark.modified` (`var(--brass)`), `.git-mark.added` (verde existente del proyecto si hay token; si no, `#3a9d5d`), `.git-mark.deleted` (`var(--danger, #c0392b)`), `.deleted-files` (margen superior 14px).

- [ ] **Paso 5: correr**

Run: `cd frontend && npx tsc -b && npm test -- --run`
Expected: PASS

- [ ] **Paso 6: check manual** (usuario)

Con el server y la desktop levantados (`desktop/scripts/build-frontend.sh` antes): clonar un repo real (privado si hay), reiniciar y ver la misma carpeta; editar un archivo afuera, volver a teamup y ver `M` y el diff; borrar un archivo y verlo en "Deleted"; renombrar la carpeta y ver "The linked folder is missing.".

- [ ] **Paso 7: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): marcas de cambios, borrados, rama y refresco en Project (fase 3b)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 7: cierre (corte 6)

**Archivos:**
- Modificar: `docs/ROADMAP.md`, `docs/specs/desktop-local-first.md`

- [ ] **Paso 1: documentación**

`docs/ROADMAP.md`:
- Fila 3: `| 3 | Desktop local-first (Wails, SQLite, outbox, Git) | ✅ Hecha (3a y 3b) | docs/specs/desktop-local-first.md, docs/superpowers/specs/2026-09-23-desktop-git-design.md |`.
- Sección "Fase 6 — Agentes": agregar "Acciones de git desde teamup (cambiar de rama, pull, commit, push), pospuestas desde 3b; y terminal embebida para CLIs de agentes (ver dirección de producto)".
- Fecha de "Estado actual" al día del commit.

`docs/specs/desktop-local-first.md`: en "Out" y en la línea "Fase 3b spec (Git, workspace folder): to be written", apuntar a `docs/superpowers/specs/2026-09-23-desktop-git-design.md`.

- [ ] **Paso 2: verificación completa**

Run:
```bash
cd desktop && go test ./... && gofmt -l internal cmd
cd ../frontend && npx tsc -b && npm test -- --run
```
Expected: todo PASS, gofmt sin salida. Buscar que no quede "available in fase 3b": `grep -rn "fase 3b" desktop frontend/src` sin resultados en código.

- [ ] **Paso 3: commit**

```bash
git add docs
git commit -m "docs: cerrar la fase 3b en el roadmap

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

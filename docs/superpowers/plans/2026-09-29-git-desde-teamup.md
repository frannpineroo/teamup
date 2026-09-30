# Git desde teamup (fase 6b) — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** cambiar de rama, pull, commit por archivos y push/publish desde la vista Project,
con el `git` del sistema y sin dejar nunca el repo a medias.

**Architecture:** `gitsvc` suma escrituras que corren `git -C <root>` con el mismo entorno
sin preguntas que ya usa el clonado; go-git sigue solo para leer. El bridge las expone como
métodos de Wails y traduce los fallos a códigos. En el frontend, `GitPort` suma los métodos,
un hook `useGitActions` concentra `sync`/`busy`/`error`, y Project suma selector de ramas,
controles de sincronización, panel de cambios y un banner de error.

**Tech Stack:** Go 1.27, `git` del sistema, go-git (lecturas), Wails v3; React 19, Vitest.

**Spec:** [`docs/superpowers/specs/2026-09-29-git-desde-teamup-design.md`](../specs/2026-09-29-git-desde-teamup-design.md)

## Global Constraints

- Rama `fase-6b-git`. Un commit local por tarea. No push, no merge.
- Toda escritura usa el `git` del sistema; go-git solo lee.
- git nunca pregunta: entorno de `cloneEnv` (renombrado `gitEnv`): `GIT_TERMINAL_PROMPT=0` y SSH en batch salvo `GIT_SSH_COMMAND`/`core.sshCommand` del usuario.
- Nunca un comando de shell: cada valor es un argumento de `exec`; las rutas van después de `--`.
- Un mutex de escritura por `Service`; cada escritura termina con `InvalidateCache()`.
- Pull: `git -c pull.rebase=false pull --ff-only`. Push sin upstream: `git push -u origin <rama>`.
- Timeouts: 10 s lecturas con git (`Sync`, `AllBranches`), 30 s `Checkout`/`CreateBranch`, 2 min `Fetch`/`Pull`/`Push`/`Commit`.
- Códigos del bridge nuevos: `diverged`, `push_rejected`, `nothing_to_commit`, `invalid_branch`, `no_upstream`, `git_failed`; mensaje vacío → `bad_request`.
- Mensajes de git solo en la UI local: nunca al server, oplog ni logs.
- Textos de UI en inglés; comentarios de código en inglés; docs en español.
- Sin cambios en `server/`. No tocar la UI de agentes vieja (nota del agente, Accept/Reject).
- Tests de git aislados de la config del desarrollador: `GIT_CONFIG_GLOBAL` apunta a un archivo temporal con identidad y `commit.gpgsign=false`, y `GIT_CONFIG_NOSYSTEM=1`.

## Review Focus

- **Commit con otros archivos ya en stage** (el usuario hizo `git add` de algo en la terminal y no lo marcó): no entra en el commit. Test en la tarea 3.
- **`pull.rebase=true` en la config global del usuario**: el pull sigue siendo solo avance rápido y, con ramas separadas, no rebasea. Test en la tarea 2.
- **Nombre de rama que parece una opción** (`-D`, `--force`) o con espacios/`..`: se rechaza sin correr `git switch`. Test en la tarea 2.
- **Cambio de rama con cambios que chocan**: git se niega, llega `git_failed` con su mensaje y los archivos quedan como estaban. Test en la tarea 2.
- **Doble clic en Commit o Push**: una sola ejecución (el botón se deshabilita con `busy`). Test en la tarea 6.

---

### Tarea 1: `gitsvc`, runner, `Sync`, `AllBranches` y `Fetch`

**Files:**
- Create: `desktop/internal/gitsvc/write.go`
- Create: `desktop/internal/gitsvc/write_test.go`
- Modify: `desktop/internal/gitsvc/clone.go` (renombrar `cloneEnv` → `gitEnv`)
- Modify: `desktop/internal/gitsvc/service.go` (campo `wmu sync.Mutex` en `Service`)

**Interfaces:**
- Produces:
  - `type SyncState struct { Upstream string \`json:"upstream"\`; Ahead int \`json:"ahead"\`; Behind int \`json:"behind"\`; Detached bool \`json:"detached"\`; HasRemote bool \`json:"hasRemote"\` }`
  - `type BranchRef struct { Name string \`json:"name"\`; Remote bool \`json:"remote"\`; Current bool \`json:"current"\` }`
  - `type GitError struct { Op, Message string; Kind error }` con `Error()` y `Unwrap() error { return e.Kind }`
  - Sentinels: `ErrDiverged`, `ErrPushRejected`, `ErrNothingToCommit`, `ErrInvalidMessage`, `ErrInvalidBranch`, `ErrNoUpstreamTarget`
  - `func (s *Service) Sync(ctx) (SyncState, error)`, `AllBranches(ctx) ([]BranchRef, error)`, `Fetch(ctx) error`
  - Helper interno `func (s *Service) run(ctx, timeout, args...) (stdout, stderr string, err error)` y `func gitFailure(op, stdout, stderr string, err error, kind error) error`

- [ ] **Step 1: Helpers de test y tests que fallan** (`write_test.go`)

```go
package gitsvc_test

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

// isolateGit keeps the developer's git config (signing, hooks, pull.rebase) out of the
// tests and gives git an identity.
func isolateGit(t *testing.T) {
	t.Helper()
	needGit(t)
	cfg := filepath.Join(t.TempDir(), "gitconfig")
	body := "[user]\n\tname = test\n\temail = test@example.test\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n"
	if err := os.WriteFile(cfg, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CONFIG_GLOBAL", cfg)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
}

func gitIn(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// remoteAndClones makes a bare "origin" with one commit on main and two clones of it.
func remoteAndClones(t *testing.T) (origin, a, b string) {
	t.Helper()
	isolateGit(t)
	root := t.TempDir()
	origin = filepath.Join(root, "origin.git")
	gitIn(t, root, "init", "--bare", "-b", "main", origin)
	seed := filepath.Join(root, "seed")
	gitIn(t, root, "clone", origin, seed)
	write(t, seed, "README.md", "hi\n")
	gitIn(t, seed, "add", "-A")
	gitIn(t, seed, "commit", "-m", "initial")
	gitIn(t, seed, "push", "-u", "origin", "main")
	a, b = filepath.Join(root, "a"), filepath.Join(root, "b")
	gitIn(t, root, "clone", origin, a)
	gitIn(t, root, "clone", origin, b)
	return origin, resolved(t, a), resolved(t, b)
}

// commitIn writes a file and commits it with the system git.
func commitIn(t *testing.T, dir, name, body, msg string) {
	t.Helper()
	write(t, dir, name, body)
	gitIn(t, dir, "add", "-A")
	gitIn(t, dir, "commit", "-m", msg)
}

func TestSyncCountsAheadAndBehind(t *testing.T) {
	_, a, b := remoteAndClones(t)
	st, err := open(t, a).Sync(ctx)
	if err != nil || st != (gitsvc.SyncState{Upstream: "origin/main", HasRemote: true}) {
		t.Fatalf("clean = %+v, %v", st, err)
	}
	commitIn(t, a, "a.txt", "a\n", "a1")
	commitIn(t, a, "a2.txt", "a\n", "a2")
	commitIn(t, b, "b.txt", "b\n", "b1")
	gitIn(t, b, "push")
	gitIn(t, a, "fetch")
	st, err = open(t, a).Sync(ctx)
	if err != nil || st.Ahead != 2 || st.Behind != 1 {
		t.Fatalf("diverged = %+v, %v", st, err)
	}
}

func TestSyncWithoutUpstreamDetachedAndNoRemote(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	gitIn(t, a, "switch", "-c", "feature")
	st, err := open(t, a).Sync(ctx)
	if err != nil || st != (gitsvc.SyncState{HasRemote: true}) {
		t.Fatalf("no upstream = %+v, %v", st, err)
	}
	gitIn(t, a, "switch", "--detach", "HEAD")
	st, err = open(t, a).Sync(ctx)
	if err != nil || !st.Detached || st.Upstream != "" {
		t.Fatalf("detached = %+v, %v", st, err)
	}

	isolateGit(t)
	local := newRepo(t, map[string]string{"x.txt": "x"})
	st, err = open(t, local).Sync(ctx)
	if err != nil || st.HasRemote || st.Upstream != "" {
		t.Fatalf("no remote = %+v, %v", st, err)
	}
}

func TestSyncOnARepoWithoutCommits(t *testing.T) {
	isolateGit(t)
	dir := t.TempDir()
	gitIn(t, dir, "init", "-b", "main")
	s, err := gitsvc.Open(ctx, dir, gitsvc.Options{})
	if err != nil {
		t.Fatal(err)
	}
	if st, err := s.Sync(ctx); err != nil || st.Upstream != "" || st.Detached {
		t.Fatalf("empty = %+v, %v", st, err)
	}
}

func TestAllBranchesListsLocalThenRemote(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "zeta")
	gitIn(t, b, "push", "-u", "origin", "zeta")
	gitIn(t, b, "switch", "-c", "alpha")
	gitIn(t, b, "push", "-u", "origin", "alpha")
	gitIn(t, a, "switch", "-c", "local-only")
	gitIn(t, a, "branch", "alpha", "origin/main") // a local "alpha" hides origin/alpha
	svc := open(t, a)
	if err := svc.Fetch(ctx); err != nil {
		t.Fatal(err)
	}
	got, err := svc.AllBranches(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, br := range got {
		n := br.Name
		if br.Remote {
			n += "(r)"
		}
		if br.Current {
			n += "*"
		}
		names = append(names, n)
	}
	want := "local-only*,alpha,main,origin/zeta(r)"
	if strings.Join(names, ",") != want {
		t.Fatalf("branches = %v, want %s", names, want)
	}
}

func TestFetchWithoutOrigin(t *testing.T) {
	isolateGit(t)
	local := newRepo(t, map[string]string{"x.txt": "x"})
	if err := open(t, local).Fetch(ctx); !errors.Is(err, gitsvc.ErrNoUpstreamTarget) {
		t.Fatalf("err = %v", err)
	}
}
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd desktop && go test ./internal/gitsvc/ -run 'Sync|AllBranches|Fetch'`
Expected: FAIL (no compila: `SyncState`, `Sync`, `AllBranches`, `Fetch` no existen).

- [ ] **Step 3: Renombrar `cloneEnv` → `gitEnv`** en `clone.go` (definición, comentario y la llamada en `Clone`), sin cambiar su comportamiento.

- [ ] **Step 4: Mutex de escritura** en `service.go`, dentro de `Service`:

```go
	// wmu serialises the system-git writes on this clone (see write.go).
	wmu sync.Mutex
```

- [ ] **Step 5: Implementar `write.go` (parte 1)**

```go
package gitsvc

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"sort"
	"strings"
	"time"
)

// Writes and the reads that need git's own view (upstreams, remote branches) run the
// system git, like Clone: it honours the user's credentials, hooks, signing and identity,
// and it never prompts. go-git keeps serving the other reads.

const (
	localTimeout   = 10 * time.Second
	switchTimeout  = 30 * time.Second
	networkTimeout = 2 * time.Minute
)

var (
	ErrDiverged         = errors.New("gitsvc: the branch and its upstream have diverged")
	ErrPushRejected     = errors.New("gitsvc: the remote rejected the push")
	ErrNothingToCommit  = errors.New("gitsvc: nothing to commit")
	ErrInvalidMessage   = errors.New("gitsvc: empty commit message")
	ErrInvalidBranch    = errors.New("gitsvc: invalid branch name")
	ErrNoUpstreamTarget = errors.New("gitsvc: nowhere to pull from or push to")
)

// GitError is a failed git command. Message is git's own last line; Kind is one of the
// sentinels above when the failure is one the UI explains, nil otherwise.
type GitError struct {
	Op      string
	Message string
	Kind    error
}

func (e *GitError) Error() string { return "gitsvc: git " + e.Op + " failed: " + e.Message }
func (e *GitError) Unwrap() error { return e.Kind }

type SyncState struct {
	Upstream  string `json:"upstream"`
	Ahead     int    `json:"ahead"`
	Behind    int    `json:"behind"`
	Detached  bool   `json:"detached"`
	HasRemote bool   `json:"hasRemote"`
}

type BranchRef struct {
	Name    string `json:"name"`
	Remote  bool   `json:"remote"`
	Current bool   `json:"current"`
}

// run executes git -C root args... without prompts. A cancelled or timed-out context
// comes back as the context error.
func (s *Service) run(ctx context.Context, timeout time.Duration, args ...string) (string, string, error) {
	gitBin, path, err := findGit(ctx)
	if err != nil {
		return "", "", err
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, gitBin, append([]string{"-C", s.root}, args...)...)
	cmd.Env = gitEnv(ctx, gitBin, path)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	err = cmd.Run()
	if err != nil && ctx.Err() != nil {
		return stdout.String(), stderr.String(), ctx.Err()
	}
	return stdout.String(), stderr.String(), err
}

// gitFailure turns a failed run into an error for the bridge. Context and git-missing
// errors pass through; anything else becomes a GitError carrying git's last line.
func gitFailure(op, stdout, stderr string, err error, kind error) error {
	var ee *exec.ExitError
	if !errors.As(err, &ee) {
		return err
	}
	out := strings.TrimSpace(stderr)
	if out == "" {
		out = strings.TrimSpace(stdout)
	}
	return &GitError{Op: op, Message: lastLine(out, err), Kind: kind}
}

// Sync reports the checked-out branch's upstream and how far it is ahead and behind.
func (s *Service) Sync(ctx context.Context) (SyncState, error) {
	var st SyncState
	remotes, stderr, err := s.run(ctx, localTimeout, "remote")
	if err != nil {
		return st, gitFailure("remote", remotes, stderr, err, nil)
	}
	st.HasRemote = hasLine(remotes, "origin")
	if _, _, err := s.run(ctx, localTimeout, "symbolic-ref", "-q", "HEAD"); err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			st.Detached = true
			return st, nil
		}
		return st, err
	}
	up, _, err := s.run(ctx, localTimeout, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return st, nil // no upstream, or no commits yet
		}
		return st, err
	}
	st.Upstream = strings.TrimSpace(up)
	counts, stderr, err := s.run(ctx, localTimeout, "rev-list", "--left-right", "--count", "HEAD...@{u}")
	if err != nil {
		return st, gitFailure("rev-list", counts, stderr, err, nil)
	}
	if _, err := fmt.Sscan(counts, &st.Ahead, &st.Behind); err != nil {
		return st, fmt.Errorf("gitsvc: parse rev-list %q: %w", counts, err)
	}
	return st, nil
}

// AllBranches lists local branches and origin's branches that have no local branch of the
// same name. The current branch comes first, then locals, then remotes, each by name.
func (s *Service) AllBranches(ctx context.Context) ([]BranchRef, error) {
	out, stderr, err := s.run(ctx, localTimeout, "for-each-ref", "--format=%(refname)%09%(HEAD)", "refs/heads", "refs/remotes/origin")
	if err != nil {
		return nil, gitFailure("for-each-ref", out, stderr, err, nil)
	}
	var local, remote []BranchRef
	locals := map[string]bool{}
	sc := bufio.NewScanner(strings.NewReader(out))
	for sc.Scan() {
		ref, head, _ := strings.Cut(sc.Text(), "\t")
		switch {
		case strings.HasPrefix(ref, "refs/heads/"):
			name := strings.TrimPrefix(ref, "refs/heads/")
			locals[name] = true
			local = append(local, BranchRef{Name: name, Current: head == "*"})
		case strings.HasPrefix(ref, "refs/remotes/origin/"):
			name := strings.TrimPrefix(ref, "refs/remotes/")
			if name == "origin/HEAD" {
				continue
			}
			remote = append(remote, BranchRef{Name: name, Remote: true})
		}
	}
	remote = slicesFilter(remote, func(b BranchRef) bool { return !locals[strings.TrimPrefix(b.Name, "origin/")] })
	sort.SliceStable(local, func(i, j int) bool {
		if local[i].Current != local[j].Current {
			return local[i].Current
		}
		return local[i].Name < local[j].Name
	})
	sort.Slice(remote, func(i, j int) bool { return remote[i].Name < remote[j].Name })
	return append(local, remote...), nil
}

// Fetch updates origin's branches and prunes the deleted ones.
func (s *Service) Fetch(ctx context.Context) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	st, err := s.Sync(ctx)
	if err != nil {
		return err
	}
	if !st.HasRemote {
		return ErrNoUpstreamTarget
	}
	out, stderr, err := s.run(ctx, networkTimeout, "fetch", "--prune", "origin")
	if err != nil {
		return gitFailure("fetch", out, stderr, err, nil)
	}
	s.InvalidateCache()
	return nil
}

func hasLine(out, want string) bool {
	for _, l := range strings.Split(out, "\n") {
		if strings.TrimSpace(l) == want {
			return true
		}
	}
	return false
}

func slicesFilter[T any](in []T, keep func(T) bool) []T {
	out := in[:0]
	for _, v := range in {
		if keep(v) {
			out = append(out, v)
		}
	}
	return out
}
```

(Si `slices` de la stdlib ya da `DeleteFunc`, usar `slices.DeleteFunc(remote, func(b BranchRef) bool { return locals[...] })` y borrar `slicesFilter`.)

- [ ] **Step 6: Correr y verificar que pasan**

Run: `cd desktop && go test ./internal/gitsvc/ -count=1`
Expected: PASS (los tests nuevos y los que ya existían, incluido el clonado).

- [ ] **Step 7: Commit**

```bash
git add desktop/internal/gitsvc
git commit -m "feat(desktop): sync, ramas remotas y fetch con el git del sistema (fase 6b)"
```

---

### Tarea 2: `gitsvc`, `Checkout`, `CreateBranch`, `Pull` y `Push`

**Files:**
- Modify: `desktop/internal/gitsvc/write.go`
- Modify: `desktop/internal/gitsvc/write_test.go`

**Interfaces:**
- Consumes: `run`, `gitFailure`, `Sync`, `AllBranches`, sentinels (tarea 1).
- Produces: `func (s *Service) Checkout(ctx, name string) error`, `CreateBranch(ctx, name string) error`, `Pull(ctx) error`, `Push(ctx) error`.

- [ ] **Step 1: Tests que fallan** (sumar a `write_test.go`)

```go
func TestCheckoutLocalAndRemote(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "feature")
	commitIn(t, b, "f.txt", "f\n", "feature work")
	gitIn(t, b, "push", "-u", "origin", "feature")
	svc := open(t, a)
	if err := svc.Fetch(ctx); err != nil {
		t.Fatal(err)
	}
	if err := svc.Checkout(ctx, "origin/feature"); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, a, "rev-parse", "--abbrev-ref", "HEAD"); got != "feature" {
		t.Fatalf("branch = %q", got)
	}
	if got := gitIn(t, a, "rev-parse", "--abbrev-ref", "@{u}"); got != "origin/feature" {
		t.Fatalf("upstream = %q", got)
	}
	if err := svc.Checkout(ctx, "main"); err != nil {
		t.Fatal(err)
	}
	if err := svc.Checkout(ctx, "ghost"); !errors.Is(err, gitsvc.ErrInvalidBranch) {
		t.Fatalf("ghost err = %v", err)
	}
}

func TestCheckoutRefusesChangesThatWouldBeOverwritten(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "other")
	commitIn(t, b, "README.md", "other\n", "other readme")
	gitIn(t, b, "push", "-u", "origin", "other")
	svc := open(t, a)
	if err := svc.Fetch(ctx); err != nil {
		t.Fatal(err)
	}
	write(t, a, "README.md", "local edit\n")
	err := svc.Checkout(ctx, "origin/other")
	var ge *gitsvc.GitError
	if !errors.As(err, &ge) || ge.Kind != nil || !strings.Contains(ge.Message, "overwritten") && !strings.Contains(ge.Message, "Aborting") {
		t.Fatalf("err = %v", err)
	}
	if b, _ := os.ReadFile(filepath.Join(a, "README.md")); string(b) != "local edit\n" {
		t.Fatalf("local edit lost: %q", b)
	}
}

func TestCreateBranchValidatesTheName(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	svc := open(t, a)
	for _, bad := range []string{"", " ", "-D", "--force", "a..b", "has space", "x~1"} {
		if err := svc.CreateBranch(ctx, bad); !errors.Is(err, gitsvc.ErrInvalidBranch) {
			t.Fatalf("CreateBranch(%q) err = %v", bad, err)
		}
	}
	if err := svc.CreateBranch(ctx, "feat/new-thing"); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, a, "rev-parse", "--abbrev-ref", "HEAD"); got != "feat/new-thing" {
		t.Fatalf("branch = %q", got)
	}
}

func TestPullFastForwardsAndRefusesDiverged(t *testing.T) {
	_, a, b := remoteAndClones(t)
	commitIn(t, b, "b.txt", "b\n", "b1")
	gitIn(t, b, "push")
	svc := open(t, a)
	if err := svc.Pull(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(a, "b.txt")); err != nil {
		t.Fatalf("pull did not bring b.txt: %v", err)
	}

	commitIn(t, b, "b2.txt", "b\n", "b2")
	gitIn(t, b, "push")
	commitIn(t, a, "a.txt", "a\n", "a1")
	// The user's own config asks for rebase; teamup must still only fast-forward.
	gitIn(t, a, "config", "pull.rebase", "true")
	before := gitIn(t, a, "rev-parse", "HEAD")
	err := svc.Pull(ctx)
	if !errors.Is(err, gitsvc.ErrDiverged) {
		t.Fatalf("diverged err = %v", err)
	}
	if after := gitIn(t, a, "rev-parse", "HEAD"); after != before {
		t.Fatalf("HEAD moved from %s to %s", before, after)
	}
}

func TestPullAndPushNeedSomewhereToGo(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	svc := open(t, a)
	gitIn(t, a, "switch", "-c", "no-upstream")
	if err := svc.Pull(ctx); !errors.Is(err, gitsvc.ErrNoUpstreamTarget) {
		t.Fatalf("pull without upstream err = %v", err)
	}
	gitIn(t, a, "switch", "--detach", "HEAD")
	if err := svc.Push(ctx); !errors.Is(err, gitsvc.ErrNoUpstreamTarget) {
		t.Fatalf("push detached err = %v", err)
	}
	isolateGit(t)
	local := open(t, newRepo(t, map[string]string{"x": "x"}))
	if err := local.Push(ctx); !errors.Is(err, gitsvc.ErrNoUpstreamTarget) {
		t.Fatalf("push without origin err = %v", err)
	}
}

func TestPushPublishesAndIsRejectedWhenBehind(t *testing.T) {
	origin, a, b := remoteAndClones(t)
	svc := open(t, a)
	commitIn(t, a, "a.txt", "a\n", "a1")
	if err := svc.Push(ctx); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, origin, "rev-parse", "main"); got != gitIn(t, a, "rev-parse", "HEAD") {
		t.Fatalf("origin main = %s", got)
	}

	gitIn(t, a, "switch", "-c", "fresh")
	commitIn(t, a, "fresh.txt", "f\n", "fresh")
	if err := svc.Push(ctx); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, a, "rev-parse", "--abbrev-ref", "@{u}"); got != "origin/fresh" {
		t.Fatalf("published upstream = %q", got)
	}

	gitIn(t, a, "switch", "main")
	commitIn(t, b, "b.txt", "b\n", "b1")
	gitIn(t, b, "pull", "--ff-only")
	gitIn(t, b, "push")
	commitIn(t, a, "a2.txt", "a\n", "a2")
	if err := svc.Push(ctx); !errors.Is(err, gitsvc.ErrPushRejected) {
		t.Fatalf("rejected err = %v", err)
	}
}
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd desktop && go test ./internal/gitsvc/ -run 'Checkout|CreateBranch|Pull|Push'`
Expected: FAIL (métodos inexistentes).

- [ ] **Step 3: Implementar** (sumar a `write.go`)

```go
// Checkout switches to a local branch, or to origin/<x> by creating the local x that
// tracks it. Only names AllBranches would list are accepted.
func (s *Service) Checkout(ctx context.Context, name string) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	branches, err := s.AllBranches(ctx)
	if err != nil {
		return err
	}
	var target *BranchRef
	for i := range branches {
		if branches[i].Name == name {
			target = &branches[i]
		}
	}
	if target == nil {
		return ErrInvalidBranch
	}
	args := []string{"switch", name}
	if target.Remote {
		args = []string{"switch", "--track", name}
	}
	out, stderr, err := s.run(ctx, switchTimeout, args...)
	if err != nil {
		return gitFailure("switch", out, stderr, err, nil)
	}
	s.InvalidateCache()
	return nil
}

// CreateBranch creates name from HEAD and switches to it. check-ref-format rejects names
// git would not accept, including ones that start with "-".
func (s *Service) CreateBranch(ctx context.Context, name string) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	name = strings.TrimSpace(name)
	if name == "" || strings.HasPrefix(name, "-") {
		return ErrInvalidBranch
	}
	if _, _, err := s.run(ctx, localTimeout, "check-ref-format", "--branch", name); err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return ErrInvalidBranch
		}
		return err
	}
	out, stderr, err := s.run(ctx, switchTimeout, "switch", "-c", name)
	if err != nil {
		return gitFailure("switch", out, stderr, err, nil)
	}
	s.InvalidateCache()
	return nil
}

// Pull fast-forwards to the upstream. When the branches have diverged it changes nothing
// and returns ErrDiverged, whatever pull.rebase says in the user's config.
func (s *Service) Pull(ctx context.Context) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	st, err := s.Sync(ctx)
	if err != nil {
		return err
	}
	if !st.HasRemote || st.Detached || st.Upstream == "" {
		return ErrNoUpstreamTarget
	}
	out, stderr, err := s.run(ctx, networkTimeout, "-c", "pull.rebase=false", "pull", "--ff-only")
	if err != nil {
		var kind error
		msg := out + stderr
		if strings.Contains(msg, "Not possible to fast-forward") || strings.Contains(msg, "diverging branches") || strings.Contains(msg, "have diverged") {
			kind = ErrDiverged
		}
		return gitFailure("pull", out, stderr, err, kind)
	}
	s.InvalidateCache()
	return nil
}

// Push sends the branch to its upstream, or publishes it on origin with -u when it has
// none.
func (s *Service) Push(ctx context.Context) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	st, err := s.Sync(ctx)
	if err != nil {
		return err
	}
	if !st.HasRemote || st.Detached {
		return ErrNoUpstreamTarget
	}
	args := []string{"push"}
	if st.Upstream == "" {
		branch, stderr, err := s.run(ctx, localTimeout, "symbolic-ref", "--short", "HEAD")
		if err != nil {
			return gitFailure("symbolic-ref", branch, stderr, err, nil)
		}
		args = []string{"push", "-u", "origin", strings.TrimSpace(branch)}
	}
	out, stderr, err := s.run(ctx, networkTimeout, args...)
	if err != nil {
		var kind error
		if strings.Contains(stderr, "[rejected]") || strings.Contains(stderr, "non-fast-forward") || strings.Contains(stderr, "fetch first") {
			kind = ErrPushRejected
		}
		return gitFailure("push", out, stderr, err, kind)
	}
	s.InvalidateCache()
	return nil
}

```

Nota: `CreateBranch` rechaza `-x` antes de llamar a `check-ref-format`, porque ese comando
interpretaría el nombre como una opción. Si el mensaje de git para ramas separadas en la
versión instalada no coincide con los tres textos buscados, mirar la salida real del test y
sumar el texto; no aflojar la detección a "cualquier fallo de pull".

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd desktop && go test ./internal/gitsvc/ -count=1 -race`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/gitsvc
git commit -m "feat(desktop): cambiar de rama, crear rama, pull y push (fase 6b)"
```

---

### Tarea 3: `gitsvc`, `Commit` de los archivos elegidos

**Files:**
- Modify: `desktop/internal/gitsvc/write.go`
- Modify: `desktop/internal/gitsvc/write_test.go`

**Interfaces:**
- Consumes: `run`, `gitFailure`, `resolve` (existente), sentinels.
- Produces: `func (s *Service) Commit(ctx context.Context, paths []string, message string) error`

- [ ] **Step 1: Tests que fallan**

```go
func TestCommitOnlyThePickedFiles(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	write(t, a, "README.md", "changed\n")
	write(t, a, "keep out.txt", "not yet\n")
	write(t, a, "new dir/ñandú.txt", "nuevo\n")
	write(t, a, "staged-elsewhere.txt", "staged in the terminal\n")
	gitIn(t, a, "add", "staged-elsewhere.txt")
	svc := open(t, a)
	if err := svc.Commit(ctx, []string{"README.md", "new dir/ñandú.txt"}, "Update readme\n\nand add a file"); err != nil {
		t.Fatal(err)
	}
	files := gitIn(t, a, "show", "--name-only", "--format=", "HEAD")
	if files != "README.md\nnew dir/ñandú.txt" && files != "README.md\n\"new dir/\\303\\261and\\303\\272.txt\"" {
		t.Fatalf("committed = %q", files)
	}
	if msg := gitIn(t, a, "log", "-1", "--format=%B"); msg != "Update readme\n\nand add a file" {
		t.Fatalf("message = %q", msg)
	}
	status := gitIn(t, a, "status", "--porcelain")
	if !strings.Contains(status, "keep out.txt") || !strings.Contains(status, "staged-elsewhere.txt") {
		t.Fatalf("status after commit = %q", status)
	}
}

func TestCommitADeletion(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	if err := os.Remove(filepath.Join(a, "README.md")); err != nil {
		t.Fatal(err)
	}
	if err := open(t, a).Commit(ctx, []string{"README.md"}, "Remove readme"); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, a, "show", "--name-status", "--format=", "HEAD"); got != "D\tREADME.md" {
		t.Fatalf("committed = %q", got)
	}
}

func TestCommitRejectsBadInput(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	write(t, a, "README.md", "changed\n")
	svc := open(t, a)
	head := gitIn(t, a, "rev-parse", "HEAD")
	if err := svc.Commit(ctx, []string{"README.md"}, "  \n"); !errors.Is(err, gitsvc.ErrInvalidMessage) {
		t.Fatalf("empty message err = %v", err)
	}
	if err := svc.Commit(ctx, nil, "msg"); !errors.Is(err, gitsvc.ErrNothingToCommit) {
		t.Fatalf("no paths err = %v", err)
	}
	if err := svc.Commit(ctx, []string{"README.md", "../outside"}, "msg"); !errors.Is(err, gitsvc.ErrPathOutsideRepo) {
		t.Fatalf("outside err = %v", err)
	}
	if err := svc.Commit(ctx, []string{"."}, "msg"); !errors.Is(err, gitsvc.ErrPathOutsideRepo) {
		t.Fatalf("root err = %v", err)
	}
	if got := gitIn(t, a, "rev-parse", "HEAD"); got != head {
		t.Fatal("a rejected commit moved HEAD")
	}
}

func TestCommitNothingToCommit(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	err := open(t, a).Commit(ctx, []string{"README.md"}, "no change")
	if !errors.Is(err, gitsvc.ErrNothingToCommit) {
		t.Fatalf("err = %v", err)
	}
}

func TestCommitHookFailureKeepsTheChanges(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	hook := filepath.Join(a, ".git", "hooks", "pre-commit")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\necho 'lint: missing semicolon' >&2\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	write(t, a, "README.md", "changed\n")
	head := gitIn(t, a, "rev-parse", "HEAD")
	err := open(t, a).Commit(ctx, []string{"README.md"}, "Blocked")
	var ge *gitsvc.GitError
	if !errors.As(err, &ge) || ge.Kind != nil || !strings.Contains(ge.Message, "lint: missing semicolon") {
		t.Fatalf("err = %v", err)
	}
	if got := gitIn(t, a, "rev-parse", "HEAD"); got != head {
		t.Fatal("the hook did not stop the commit")
	}
	if b, _ := os.ReadFile(filepath.Join(a, "README.md")); string(b) != "changed\n" {
		t.Fatalf("change lost: %q", b)
	}
}
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd desktop && go test ./internal/gitsvc/ -run Commit`
Expected: FAIL (`Commit` no existe).

- [ ] **Step 3: Implementar**

```go
// Commit commits exactly paths, with message. Other changes, even ones already staged,
// stay out of the commit. The repository's hooks run as they would in a terminal.
func (s *Service) Commit(ctx context.Context, paths []string, message string) error {
	if strings.TrimSpace(message) == "" {
		return ErrInvalidMessage
	}
	if len(paths) == 0 {
		return ErrNothingToCommit
	}
	clean := make([]string, 0, len(paths))
	for _, p := range paths {
		_, c, err := s.resolve(p)
		if err != nil {
			return err
		}
		if c == "" {
			return fmt.Errorf("%w: %q is the repository root", ErrPathOutsideRepo, p)
		}
		clean = append(clean, c)
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	// add first: commit --only needs new files to be known to git.
	addArgs := append([]string{"add", "-A", "--"}, clean...)
	if out, stderr, err := s.run(ctx, networkTimeout, addArgs...); err != nil {
		return gitFailure("add", out, stderr, err, nil)
	}
	commitArgs := append([]string{"commit", "-m", message, "--"}, clean...)
	out, stderr, err := s.run(ctx, networkTimeout, commitArgs...)
	s.InvalidateCache()
	if err != nil {
		var kind error
		if all := out + stderr; strings.Contains(all, "nothing to commit") || strings.Contains(all, "no changes added to commit") {
			kind = ErrNothingToCommit
		}
		return gitFailure("commit", out, stderr, err, kind)
	}
	return nil
}
```

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd desktop && go test ./internal/gitsvc/ -count=1 -race && GOOS=windows go vet ./internal/gitsvc/`
Expected: PASS y vet limpio.

Si `TestCommitNothingToCommit` muestra que git sale con 0 o con otro texto cuando el archivo
no cambió, mirar la salida real y ajustar la detección (no el test).

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/gitsvc
git commit -m "feat(desktop): commit de los archivos elegidos con el git del sistema (fase 6b)"
```

---

### Tarea 4: bridge, shim y códigos de error

**Files:**
- Modify: `desktop/internal/bridge/git.go`
- Create: `desktop/internal/bridge/gitwrite_test.go`
- Modify: `desktop/internal/bridge/bridge_test.go` (`TestMethodSetMatchesBridgeApi`)
- Modify: `desktop/internal/shell/bridgeshim.go` (`Methods`)

**Interfaces:**
- Consumes: métodos de `gitsvc` de las tareas 1-3, `read`, `linked`, `gitError`, `Folder`.
- Produces (Wails, nombres exactos que usa la tarea 6):
  - `GitSync() (gitsvc.SyncState, error)`
  - `GitFetch() error`
  - `GitAllBranches() ([]gitsvc.BranchRef, error)`
  - `GitCheckout(name string) (Folder, error)`
  - `GitCreateBranch(name string) (Folder, error)`
  - `GitPull() error`
  - `GitCommit(pathsJson, message string) error`
  - `GitPush() error`

- [ ] **Step 1: Tests que fallan** (`gitwrite_test.go`)

```go
package bridge_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/bridge"
)

func isolateGit(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	cfg := filepath.Join(t.TempDir(), "gitconfig")
	body := "[user]\n\tname = test\n\temail = test@example.test\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n"
	if err := os.WriteFile(cfg, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CONFIG_GLOBAL", cfg)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
}

func sh(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// linkedClone returns a bridge whose active workspace is linked to a clone of a bare
// origin, plus a second clone ("teammate") of the same origin.
func linkedClone(t *testing.T) (*bridge.Bridge, string, string) {
	t.Helper()
	isolateGit(t)
	root := t.TempDir()
	origin := filepath.Join(root, "origin.git")
	sh(t, root, "init", "--bare", "-b", "main", origin)
	mate := filepath.Join(root, "mate")
	sh(t, root, "clone", origin, mate)
	if err := os.WriteFile(filepath.Join(mate, "README.md"), []byte("hi\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mate, "add", "-A")
	sh(t, mate, "commit", "-m", "initial")
	sh(t, mate, "push", "-u", "origin", "main")
	mine := filepath.Join(root, "mine")
	sh(t, root, "clone", origin, mine)
	b := gitBridge(t)
	if _, err := b.OpenWorkspace(mine); err != nil {
		t.Fatal(err)
	}
	mine, _ = filepath.EvalSymlinks(mine)
	return b, mine, mate
}

func TestGitWriteFlowThroughTheBridge(t *testing.T) {
	b, mine, mate := linkedClone(t)
	if st, err := b.GitSync(); err != nil || st.Upstream != "origin/main" || !st.HasRemote {
		t.Fatalf("sync = %+v, %v", st, err)
	}
	if err := os.WriteFile(filepath.Join(mine, "a.txt"), []byte("a\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mine, "b.txt"), []byte("b\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := b.GitCommit(`["a.txt"]`, "Add a"); err != nil {
		t.Fatal(err)
	}
	if st, _ := b.GitSync(); st.Ahead != 1 {
		t.Fatalf("after commit = %+v", st)
	}
	if err := b.GitPush(); err != nil {
		t.Fatal(err)
	}
	f, err := b.GitCreateBranch("feature-x")
	if err != nil || f.Branch != "feature-x" {
		t.Fatalf("create = %+v, %v", f, err)
	}
	if err := b.GitPush(); err != nil { // publishes
		t.Fatal(err)
	}
	f, err = b.GitCheckout("main")
	if err != nil || f.Branch != "main" {
		t.Fatalf("checkout = %+v, %v", f, err)
	}
	sh(t, mate, "pull", "--ff-only")
	if err := os.WriteFile(filepath.Join(mate, "m.txt"), []byte("m\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mate, "add", "-A")
	sh(t, mate, "commit", "-m", "mate")
	sh(t, mate, "push")
	if err := b.GitFetch(); err != nil {
		t.Fatal(err)
	}
	if st, _ := b.GitSync(); st.Behind != 1 {
		t.Fatalf("behind = %+v", st)
	}
	if err := b.GitPull(); err != nil {
		t.Fatal(err)
	}
	branches, err := b.GitAllBranches()
	if err != nil || len(branches) < 2 || branches[0].Name != "main" || !branches[0].Current {
		t.Fatalf("branches = %+v, %v", branches, err)
	}
}

func TestGitWriteErrorCodes(t *testing.T) {
	b, mine, mate := linkedClone(t)
	assertCode(t, b.GitCommit(`["README.md"]`, "   "), "bad_request")
	assertCode(t, b.GitCommit(`not json`, "msg"), "bad_request")
	assertCode(t, b.GitCommit(`["README.md"]`, "nothing changed"), "nothing_to_commit")
	_, err := b.GitCreateBranch("-D")
	assertCode(t, err, "invalid_branch")
	_, err = b.GitCheckout("ghost")
	assertCode(t, err, "invalid_branch")

	// Diverged pull and rejected push.
	if err := os.WriteFile(filepath.Join(mate, "m.txt"), []byte("m\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mate, "add", "-A")
	sh(t, mate, "commit", "-m", "mate")
	sh(t, mate, "push")
	if err := os.WriteFile(filepath.Join(mine, "x.txt"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := b.GitCommit(`["x.txt"]`, "mine"); err != nil {
		t.Fatal(err)
	}
	assertCode(t, b.GitPush(), "push_rejected")
	if err := b.GitFetch(); err != nil {
		t.Fatal(err)
	}
	assertCode(t, b.GitPull(), "diverged")

	// Nowhere to go.
	sh(t, mine, "switch", "--detach", "HEAD")
	assertCode(t, b.GitPush(), "no_upstream")

	// A failing hook reaches the page with git's message.
	sh(t, mine, "switch", "main")
	hook := filepath.Join(mine, ".git", "hooks", "pre-commit")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\necho 'lint failed' >&2\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mine, "y.txt"), []byte("y\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	err = b.GitCommit(`["y.txt"]`, "blocked")
	assertCode(t, err, "git_failed")
	if !strings.Contains(err.Error(), "lint failed") {
		t.Fatalf("message = %v", err)
	}
}

func TestGitWritesNeedALinkedFolder(t *testing.T) {
	b := gitBridge(t)
	_, err := b.GitSync()
	assertCode(t, err, "not_linked")
	assertCode(t, b.GitPush(), "not_linked")
}
```

Actualizar `TestMethodSetMatchesBridgeApi` (orden alfabético):

```go
	want := []string{"AcceptInvitation", "AgentCLIs", "CloneWorkspace", "CreateAgent", "CreateInvitation",
		"GitAllBranches", "GitBranches", "GitCheckout", "GitCommit", "GitCreateBranch", "GitDiff", "GitFetch",
		"GitFile", "GitHead", "GitPull", "GitPush", "GitStatus", "GitSync", "GitTree",
		"ListAgents", "ListMembers",
		"Mutate", "OpenWorkspace", "PickWorkspaceFolder", "PublishPresence", "Resume",
		"Session", "SignIn", "SignOut", "Snapshot",
		"TerminalClose", "TerminalList", "TerminalOpen", "TerminalResize", "TerminalSupported", "TerminalWrite",
		"Typing", "WorkspaceFolder"}
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd desktop && go test ./internal/bridge/ ./internal/shell/`
Expected: FAIL (métodos inexistentes).

- [ ] **Step 3: Implementar** (en `git.go`)

Generalizar `read` para aceptar un timeout y sumar `gitWriteTimeout`:

```go
const gitWriteTimeout = 3 * time.Minute // gitsvc bounds each command; this bounds the call

// read runs fn on the linked clone.
func read[T any](b *Bridge, fn func(context.Context, *gitsvc.Service) (T, error)) (T, error) {
	return onClone(b, callTimeout, fn)
}

func onClone[T any](b *Bridge, timeout time.Duration, fn func(context.Context, *gitsvc.Service) (T, error)) (T, error) {
	var zero T
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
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

// writeGit runs a write on the linked clone; a nil error needs no result.
func writeGit(b *Bridge, fn func(context.Context, *gitsvc.Service) error) error {
	_, err := onClone(b, gitWriteTimeout, func(ctx context.Context, s *gitsvc.Service) (struct{}, error) {
		return struct{}{}, fn(ctx, s)
	})
	return err
}

func (b *Bridge) GitSync() (gitsvc.SyncState, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (gitsvc.SyncState, error) { return s.Sync(ctx) })
}

func (b *Bridge) GitAllBranches() ([]gitsvc.BranchRef, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) ([]gitsvc.BranchRef, error) { return s.AllBranches(ctx) })
}

func (b *Bridge) GitFetch() error {
	return writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Fetch(ctx) })
}

func (b *Bridge) GitPull() error {
	return writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Pull(ctx) })
}

func (b *Bridge) GitPush() error {
	return writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Push(ctx) })
}

func (b *Bridge) GitCommit(pathsJSON, message string) error {
	var paths []string
	if err := json.Unmarshal([]byte(pathsJSON), &paths); err != nil {
		return &Error{Code: "bad_request", Message: "paths must be a JSON array of strings"}
	}
	return writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Commit(ctx, paths, message) })
}

// GitCheckout and GitCreateBranch answer with the folder, whose branch is the new one.
func (b *Bridge) GitCheckout(name string) (Folder, error) {
	if err := writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Checkout(ctx, name) }); err != nil {
		return Folder{}, err
	}
	return b.WorkspaceFolder()
}

func (b *Bridge) GitCreateBranch(name string) (Folder, error) {
	if err := writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.CreateBranch(ctx, name) }); err != nil {
		return Folder{}, err
	}
	return b.WorkspaceFolder()
}
```

En `gitError`, antes del `return toError(err)` final, sumar (el orden importa: los
sentinels vía `errors.Is` atraviesan el `Unwrap` de `GitError`):

```go
	var ge *gitsvc.GitError
	errors.As(err, &ge)
	gitMsg := func(fallback string) string {
		if ge != nil && ge.Message != "" {
			return ge.Message
		}
		return fallback
	}
	switch {
	case errors.Is(err, gitsvc.ErrDiverged):
		return &Error{Code: "diverged", Message: gitMsg("the branch and its upstream have diverged")}
	case errors.Is(err, gitsvc.ErrPushRejected):
		return &Error{Code: "push_rejected", Message: gitMsg("the remote rejected the push")}
	case errors.Is(err, gitsvc.ErrNothingToCommit):
		return &Error{Code: "nothing_to_commit", Message: "nothing to commit"}
	case errors.Is(err, gitsvc.ErrInvalidMessage):
		return &Error{Code: "bad_request", Message: "the commit message is empty"}
	case errors.Is(err, gitsvc.ErrInvalidBranch):
		return &Error{Code: "invalid_branch", Message: "that is not a valid branch name"}
	case errors.Is(err, gitsvc.ErrNoUpstreamTarget):
		return &Error{Code: "no_upstream", Message: "this branch has nowhere to pull from or push to"}
	case ge != nil:
		return &Error{Code: "git_failed", Message: ge.Message}
	}
```

Nota: `ErrPathOutsideRepo` ya mapea a `bad_request` en `gitError`, lo que cubre una ruta de
commit fuera del repo.

Shim (`bridgeshim.go`), sumar al final de `Methods`:

```go
	"GitSync", "GitFetch", "GitAllBranches", "GitCheckout", "GitCreateBranch", "GitPull", "GitCommit", "GitPush"}
```

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd desktop && go test ./internal/bridge/ ./internal/shell/ -count=1 -race && go vet ./...`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/bridge desktop/internal/shell
git commit -m "feat(desktop): escrituras de git en el bridge con sus códigos de error (fase 6b)"
```

---

### Tarea 5: specs normativas

**Files:**
- Modify: `shared/api.md` (bloque de `GitPort` y el párrafo de códigos de error del bridge)
- Modify: `shared/entities.md` ("Not persisted")

- [ ] **Step 1: `shared/api.md`**

En `interface GitPort`, después de `clone(...)`, sumar:

```ts
  sync(): Promise<GitSync>                         // upstream and ahead/behind of the checked-out branch
  fetch(): Promise<void>                           // git fetch --prune origin
  allBranches(): Promise<GitBranchRef[]>           // local branches, then origin's without a local twin
  checkout(name: string): Promise<WorkspaceFolder> // local, or origin/<x> creating the tracking x
  createBranch(name: string): Promise<WorkspaceFolder>
  pull(): Promise<void>                            // fast-forward only
  commit(paths: string[], message: string): Promise<void> // only these paths
  push(): Promise<void>                            // publishes with -u origin when there is no upstream
```

Y arriba del bloque, junto a `WorkspaceFolder` y `GitChange`:

```ts
type GitSync = { upstream: string; ahead: number; behind: number; detached: boolean; hasRemote: boolean }
type GitBranchRef = { name: string; remote: boolean; current: boolean }
```

Después del párrafo "The link lives in the local `device_workspaces` table…", sumar:

```markdown
Writes run the system `git` in the linked clone, like clone: the user's credentials,
hooks, commit signing and identity apply, and git never prompts (a missing credential is an
error, not a hang). Pull only fast-forwards; when the branch and its upstream have diverged
it changes nothing and fails with `diverged`, to be resolved in the terminal. Push without
an upstream publishes the branch with `-u origin <branch>`. Commit takes exactly the given
paths, even when other changes are staged, and runs the repository's hooks. Write error
codes: `diverged`, `push_rejected`, `nothing_to_commit`, `invalid_branch`, `no_upstream`
(no `origin`, no upstream to pull from, or a detached HEAD), `git_failed` (message is
git's: a failing hook, authentication, changes a checkout would overwrite), and
`bad_request` for an empty commit message or a path outside the clone.
```

- [ ] **Step 2: `shared/entities.md`**

En "Not persisted", en la línea de `GitService` (`FileNode`…), sumar a la lista:
`GitSync` (upstream, ahead/behind) y `GitBranchRef` (local and remote branch list).

- [ ] **Step 3: Commit**

```bash
git add shared/api.md shared/entities.md
git commit -m "docs(specs): escrituras de git en GitPort (fase 6b)"
```

---

### Tarea 6: puerto del cliente, fake y `useGitActions`

**Files:**
- Modify: `frontend/src/client/types.ts`
- Modify: `frontend/src/client/bridgeClient.ts`
- Modify: `frontend/src/test/fakeClient.ts`
- Create: `frontend/src/store/gitActions.ts`
- Test: `frontend/src/store/gitActions.test.tsx`

**Interfaces:**
- Consumes: métodos Wails de la tarea 4.
- Produces:
  - `GitSync`, `GitBranchRef` y los 8 métodos en `GitPort` (tipos del spec).
  - `export type GitBusy = 'pull' | 'push' | 'commit' | 'checkout' | 'fetch' | null`
  - `export type GitActionError = { code: string; message: string }`
  - `export type GitActions = { sync: GitSync | null; busy: GitBusy; error: GitActionError | null; dismissError(): void; pull(): Promise<boolean>; push(): Promise<boolean>; commit(paths: string[], message: string): Promise<boolean>; checkout(name: string): Promise<boolean>; createBranch(name: string): Promise<boolean> }`
  - `export function useGitActions(): GitActions`

- [ ] **Step 1: Tipos y puerto** (`types.ts`, junto a `WorkspaceFolder`)

```ts
/** Where the checked-out branch stands against its upstream on origin. */
export type GitSync = { upstream: string; ahead: number; behind: number; detached: boolean; hasRemote: boolean }
export type GitBranchRef = { name: string; remote: boolean; current: boolean }
```

y en `GitPort`, después de `clone`:

```ts
  /** Upstream and ahead/behind counts of the checked-out branch. */
  sync(): Promise<GitSync>
  fetch(): Promise<void>
  /** Local branches, then origin's branches that have no local branch of the same name. */
  allBranches(): Promise<GitBranchRef[]>
  /** A local branch, or origin/<x>, which creates the local x that tracks it. */
  checkout(name: string): Promise<WorkspaceFolder>
  createBranch(name: string): Promise<WorkspaceFolder>
  /** Fast-forward only; a diverged branch fails with `diverged`. */
  pull(): Promise<void>
  /** Commits exactly these paths, running the repository's hooks. */
  commit(paths: string[], message: string): Promise<void>
  /** Publishes the branch on origin when it has no upstream yet. */
  push(): Promise<void>
```

- [ ] **Step 2: `BridgeClient`**

En `BridgeApi`:

```ts
  GitSync(): Promise<GitSync>
  GitFetch(): Promise<void>
  GitAllBranches(): Promise<GitBranchRef[]>
  GitCheckout(name: string): Promise<WorkspaceFolder>
  GitCreateBranch(name: string): Promise<WorkspaceFolder>
  GitPull(): Promise<void>
  GitCommit(pathsJson: string, message: string): Promise<void>
  GitPush(): Promise<void>
```

En `readonly git: GitPort = { … }`, después de `clone`:

```ts
    sync: () => viaBridge(this.api.GitSync()),
    fetch: () => viaBridge(this.api.GitFetch()),
    allBranches: () => viaBridge(this.api.GitAllBranches()),
    checkout: (name) => viaBridge(this.api.GitCheckout(name)),
    createBranch: (name) => viaBridge(this.api.GitCreateBranch(name)),
    pull: () => viaBridge(this.api.GitPull()),
    commit: (paths, message) => viaBridge(this.api.GitCommit(JSON.stringify(paths), message)),
    push: () => viaBridge(this.api.GitPush()),
```

(importar `GitSync`, `GitBranchRef`.)

- [ ] **Step 3: `FakeClient.git`** (sumar al objeto `git`)

```ts
    sync: vi.fn(async (): Promise<GitSync> => ({ upstream: 'origin/main', ahead: 0, behind: 0, detached: false, hasRemote: true })),
    fetch: vi.fn(async () => {}),
    allBranches: vi.fn(async (): Promise<GitBranchRef[]> => [
      { name: 'main', remote: false, current: true },
      { name: 'develop', remote: false, current: false },
      { name: 'origin/feature-login', remote: true, current: false },
    ]),
    checkout: vi.fn(async (name: string): Promise<WorkspaceFolder> => ({ path: '/repo', state: 'linked', branch: name.replace(/^origin\//, '') })),
    createBranch: vi.fn(async (name: string): Promise<WorkspaceFolder> => ({ path: '/repo', state: 'linked', branch: name })),
    pull: vi.fn(async () => {}),
    commit: vi.fn(async (_paths: string[], _message: string) => {}),
    push: vi.fn(async () => {}),
```

(importar `GitSync`, `GitBranchRef`.)

- [ ] **Step 4: Tests de `useGitActions` que fallan** (`store/gitActions.test.tsx`)

```tsx
import { act, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../client/types'
import { bootWorkspace, freshClient } from '../test/boot'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function boot() {
  const client = await freshClient()
  let actions: import('./gitActions').GitActions | null = null
  const probe = async () => {
    const { useGitActions } = await import('./gitActions')
    function Probe() {
      actions = useGitActions()
      return <span data-testid="busy">{String(actions.busy)}</span>
    }
    return <Probe />
  }
  const ctx = await bootWorkspace({}, probe, { client })
  await waitFor(() => expect(actions?.sync).not.toBeNull())
  return { ...ctx, client, get actions() { return actions! } }
}

describe('useGitActions', () => {
  it('loads sync for a linked folder', async () => {
    const { actions, client } = await boot()
    expect(client.git.sync).toHaveBeenCalled()
    expect(actions.sync).toEqual({ upstream: 'origin/main', ahead: 0, behind: 0, detached: false, hasRemote: true })
  })

  it('commits, reloads git and sync, and toasts', async () => {
    const t = await boot()
    const syncCalls = t.client.git.sync.mock.calls.length
    const statusCalls = t.client.git.status.mock.calls.length
    let ok = false
    await act(async () => {
      ok = await t.actions.commit(['a.ts', 'b.ts'], 'Fix')
    })
    expect(ok).toBe(true)
    expect(t.client.git.commit).toHaveBeenCalledWith(['a.ts', 'b.ts'], 'Fix')
    await waitFor(() => expect(t.client.git.status.mock.calls.length).toBeGreaterThan(statusCalls))
    expect(t.client.git.sync.mock.calls.length).toBeGreaterThan(syncCalls)
    expect(await screen.findByText('Committed 2 files')).toBeTruthy()
  })

  it('keeps the error and the code when an action fails', async () => {
    const t = await boot()
    t.client.git.pull.mockRejectedValueOnce(new ApiError('diverged', 'Not possible to fast-forward, aborting.'))
    let ok = true
    await act(async () => {
      ok = await t.actions.pull()
    })
    expect(ok).toBe(false)
    expect(t.actions.error).toEqual({ code: 'diverged', message: 'Not possible to fast-forward, aborting.' })
    act(() => t.actions.dismissError())
    expect(t.actions.error).toBeNull()
  })

  it('runs one action at a time', async () => {
    const t = await boot()
    let release!: () => void
    t.client.git.push.mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
    let first!: Promise<boolean>
    act(() => {
      first = t.actions.push()
    })
    await waitFor(() => expect(screen.getByTestId('busy').textContent).toBe('push'))
    let second = true
    await act(async () => {
      second = await t.actions.push()
    })
    expect(second).toBe(false)
    expect(t.client.git.push).toHaveBeenCalledTimes(1)
    await act(async () => {
      release()
      await first
    })
    expect(screen.getByTestId('busy').textContent).toBe('null')
  })

  it('names the upstream or the published branch in the toast', async () => {
    const t = await boot()
    await act(async () => void (await t.actions.push()))
    expect(await screen.findByText('Pushed to origin/main')).toBeTruthy()
    t.client.git.sync.mockResolvedValue({ upstream: '', ahead: 0, behind: 0, detached: false, hasRemote: true })
    t.client.git.folder.mockResolvedValue({ path: '/repo', state: 'linked', branch: 'develop' })
    await act(async () => void (await t.actions.checkout('develop')))
    await waitFor(() => expect(t.actions.sync?.upstream).toBe(''))
    await act(async () => void (await t.actions.push()))
    expect(await screen.findByText('Published develop')).toBeTruthy()
  })
})
```

Run: `cd frontend && npx vitest run src/store/gitActions.test.tsx`
Expected: FAIL (módulo inexistente).

- [ ] **Step 5: Implementar `store/gitActions.ts`**

```ts
/**
 * Git write actions for Project: sync state, the one action in flight and the last
 * failure. Kept out of workspace.tsx; it reuses the workspace's reloadGit and toast.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { client } from '../client'
import { ApiError, type GitSync } from '../client/types'
import { useWorkspace } from './workspace'

export type GitBusy = 'pull' | 'push' | 'commit' | 'checkout' | 'fetch' | null
export type GitActionError = { code: string; message: string }
export type GitActions = {
  sync: GitSync | null
  busy: GitBusy
  error: GitActionError | null
  dismissError(): void
  pull(): Promise<boolean>
  push(): Promise<boolean>
  commit(paths: string[], message: string): Promise<boolean>
  checkout(name: string): Promise<boolean>
  createBranch(name: string): Promise<boolean>
}

const errorOf = (err: unknown): GitActionError =>
  err instanceof ApiError
    ? { code: err.code, message: err.message }
    : { code: 'internal', message: err instanceof Error ? err.message : 'That did not go through' }

export function useGitActions(): GitActions {
  const { reloadGit, toast, gitFolder, gitChanges } = useWorkspace()
  const [sync, setSync] = useState<GitSync | null>(null)
  const [busy, setBusy] = useState<GitBusy>(null)
  const [error, setError] = useState<GitActionError | null>(null)
  const busyRef = useRef<GitBusy>(null)
  const linked = gitFolder.status === 'ready' && gitFolder.folder.state === 'linked'
  const branch = linked ? gitFolder.folder.branch : ''

  const reloadSync = useCallback(async () => {
    try {
      const next = await client.git.sync()
      setSync(next)
      return next
    } catch {
      setSync(null)
      return null
    }
  }, [])

  // Refresh / terminal commits change gitChanges; a checkout changes the branch.
  useEffect(() => {
    if (linked) void reloadSync()
  }, [linked, branch, gitChanges, reloadSync])

  const run = useCallback(
    async (op: Exclude<GitBusy, null>, action: () => Promise<unknown>, done: () => string): Promise<boolean> => {
      if (busyRef.current) return false
      busyRef.current = op
      setBusy(op)
      setError(null)
      try {
        await action()
        reloadGit()
        await reloadSync()
        toast(done())
        return true
      } catch (err) {
        setError(errorOf(err))
        return false
      } finally {
        busyRef.current = null
        setBusy(null)
      }
    },
    [reloadGit, reloadSync, toast],
  )

  const plural = (n: number) => (n === 1 ? '1 file' : `${n} files`)

  return {
    sync,
    busy,
    error,
    dismissError: () => setError(null),
    pull: () => run('pull', () => client.git.pull(), () => `Pulled from ${sync?.upstream || 'origin'}`),
    push: () => {
      const upstream = sync?.upstream
      return run('push', () => client.git.push(), () => (upstream ? `Pushed to ${upstream}` : `Published ${branch}`))
    },
    commit: (paths, message) => run('commit', () => client.git.commit(paths, message), () => `Committed ${plural(paths.length)}`),
    checkout: (name) => {
      const local = name.replace(/^origin\//, '')
      return run('checkout', () => client.git.checkout(name), () => `Switched to ${local}`)
    },
    createBranch: (name) => run('checkout', () => client.git.createBranch(name.trim()), () => `Switched to ${name.trim()}`),
  }
}
```

Run: `cd frontend && npx vitest run src/store/gitActions.test.tsx`
Expected: PASS.

- [ ] **Step 6: Correr todo**

Run: `cd frontend && npx tsc -b && npx vitest run && npm run lint`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add frontend/src/client frontend/src/test/fakeClient.ts frontend/src/store/gitActions.ts frontend/src/store/gitActions.test.tsx
git commit -m "feat(frontend): escrituras de git en GitPort y useGitActions (fase 6b)"
```

---

### Tarea 7: `SyncControls` y `BranchPicker`

**Files:**
- Create: `frontend/src/components/SyncControls.tsx`
- Test: `frontend/src/components/SyncControls.test.tsx`
- Create: `frontend/src/components/BranchPicker.tsx`
- Test: `frontend/src/components/BranchPicker.test.tsx`
- Modify: `frontend/src/index.css`

**Interfaces:**
- Consumes: `GitSync`, `GitBranchRef`, `GitBusy`, `client.git.fetch/allBranches`.
- Produces:
  - `SyncControls` props `{ sync: GitSync | null; busy: GitBusy; onPull(): void; onPush(): void }`
  - `BranchPicker` props `{ branch: string; sync: GitSync | null; busy: GitBusy; onCheckout(name: string): void; onCreate(name: string): void }`

- [ ] **Step 1: Tests de `SyncControls` que fallan**

```tsx
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { GitSync } from '../client/types'
import { SyncControls } from './SyncControls'

const base: GitSync = { upstream: 'origin/main', ahead: 0, behind: 0, detached: false, hasRemote: true }

function renderWith(sync: GitSync | null, busy: 'push' | null = null) {
  const onPull = vi.fn()
  const onPush = vi.fn()
  render(<SyncControls sync={sync} busy={busy} onPull={onPull} onPush={onPush} />)
  const pull = screen.getByRole('button', { name: 'Pull' }) as HTMLButtonElement
  const push = screen.getByRole('button', { name: /^(Push|Publish)$/ }) as HTMLButtonElement
  return { onPull, onPush, pull, push }
}

describe('SyncControls', () => {
  it('shows ahead and behind and enables what has work to do', () => {
    const { pull, push, onPull, onPush } = renderWith({ ...base, ahead: 2, behind: 1 })
    expect(screen.getByText('↑2 ↓1')).toBeTruthy()
    expect(pull.disabled).toBe(false)
    expect(push.disabled).toBe(false)
    fireEvent.click(pull)
    fireEvent.click(push)
    expect(onPull).toHaveBeenCalled()
    expect(onPush).toHaveBeenCalled()
  })

  it('disables both when up to date', () => {
    const { pull, push } = renderWith(base)
    expect(pull.disabled).toBe(true)
    expect(push.disabled).toBe(true)
    expect(pull.title).toContain('Up to date')
  })

  it('offers Publish without an upstream', () => {
    const { pull, push } = renderWith({ ...base, upstream: '' })
    expect(screen.getByText('No upstream')).toBeTruthy()
    expect(push.textContent).toBe('Publish')
    expect(push.disabled).toBe(false)
    expect(pull.disabled).toBe(true)
  })

  it('disables everything without a remote or on a detached HEAD', () => {
    let r = renderWith({ ...base, upstream: '', hasRemote: false })
    expect(screen.getByText('No remote')).toBeTruthy()
    expect(r.pull.disabled && r.push.disabled).toBe(true)
    document.body.innerHTML = ''
    r = renderWith({ ...base, upstream: '', detached: true })
    expect(r.pull.disabled && r.push.disabled).toBe(true)
    expect(r.push.title).toContain('branch')
  })

  it('disables both while an action runs', () => {
    const { pull, push } = renderWith({ ...base, ahead: 1, behind: 1 }, 'push')
    expect(pull.disabled && push.disabled).toBe(true)
  })
})
```

- [ ] **Step 2: Tests de `BranchPicker` que fallan**

```tsx
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

let client: FakeClient
beforeEach(() => {
  client = installFakeClient()
})

const sync = { upstream: 'origin/main', ahead: 0, behind: 0, detached: false, hasRemote: true }

async function renderPicker(over: Partial<{ branch: string; detached: boolean; hasRemote: boolean }> = {}) {
  const { BranchPicker } = await import('./BranchPicker')
  const onCheckout = vi.fn()
  const onCreate = vi.fn()
  render(
    <BranchPicker
      branch={over.branch ?? 'main'}
      sync={{ ...sync, detached: over.detached ?? false, hasRemote: over.hasRemote ?? true }}
      busy={null}
      onCheckout={onCheckout}
      onCreate={onCreate}
    />,
  )
  return { onCheckout, onCreate }
}

describe('BranchPicker', () => {
  it('fetches, then lists local and remote branches', async () => {
    await renderPicker()
    fireEvent.click(screen.getByRole('button', { name: /main/ }))
    await screen.findByRole('menuitem', { name: /develop/ })
    expect(client.git.fetch).toHaveBeenCalled()
    const items = screen.getAllByRole('menuitem').map((el) => el.textContent)
    expect(items[0]).toContain('main')
    expect(items[1]).toContain('develop')
    expect(items[2]).toContain('origin/feature-login')
    expect(items[2]).toContain('remote')
  })

  it('switches to the picked branch and filters', async () => {
    const { onCheckout } = await renderPicker()
    fireEvent.click(screen.getByRole('button', { name: /main/ }))
    await screen.findByRole('menuitem', { name: /develop/ })
    fireEvent.change(screen.getByPlaceholderText('Filter branches'), { target: { value: 'login' } })
    expect(screen.queryByRole('menuitem', { name: /develop/ })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /origin\/feature-login/ }))
    expect(onCheckout).toHaveBeenCalledWith('origin/feature-login')
  })

  it('creates a branch from the New branch field', async () => {
    const { onCreate } = await renderPicker()
    fireEvent.click(screen.getByRole('button', { name: /main/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New branch…' }))
    const input = screen.getByPlaceholderText('Branch name')
    fireEvent.change(input, { target: { value: 'feat/x' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onCreate).toHaveBeenCalledWith('feat/x')
  })

  it('still lists branches when the fetch fails', async () => {
    client.git.fetch.mockRejectedValueOnce(new Error('offline'))
    await renderPicker()
    fireEvent.click(screen.getByRole('button', { name: /main/ }))
    await screen.findByRole('menuitem', { name: /develop/ })
    expect(screen.getByText('Could not reach origin; showing what is known locally')).toBeTruthy()
  })

  it('does not fetch without a remote and shows a detached HEAD', async () => {
    await renderPicker({ branch: 'abc1234', detached: true, hasRemote: false })
    expect(screen.getByRole('button', { name: /Detached at abc1234/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Detached at abc1234/ }))
    await screen.findByRole('menuitem', { name: /develop/ })
    expect(client.git.fetch).not.toHaveBeenCalled()
  })

  it('closes on Escape', async () => {
    await renderPicker()
    fireEvent.click(screen.getByRole('button', { name: /main/ }))
    const menu = await screen.findByRole('menu')
    act(() => void fireEvent.keyDown(menu, { key: 'Escape' }))
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  })
})
```

Run: `cd frontend && npx vitest run src/components/SyncControls.test.tsx src/components/BranchPicker.test.tsx`
Expected: FAIL (módulos inexistentes).

- [ ] **Step 3: `SyncControls.tsx`**

```tsx
import type { GitSync } from '../client/types'
import type { GitBusy } from '../store/gitActions'

/** Ahead/behind indicator plus Pull and Push (Publish without an upstream). Disabled
 * buttons say why in their title. */
export function SyncControls({ sync, busy, onPull, onPush }: { sync: GitSync | null; busy: GitBusy; onPull(): void; onPush(): void }) {
  const noRemote = !sync?.hasRemote
  const detached = Boolean(sync?.detached)
  const upstream = sync?.upstream ?? ''
  const label = noRemote ? 'No remote' : detached ? 'Detached' : upstream ? `↑${sync!.ahead} ↓${sync!.behind}` : 'No upstream'

  const pullWhy = busy
    ? 'Another git action is running'
    : noRemote
      ? 'This repository has no origin remote'
      : detached
        ? 'Switch to a branch first'
        : !upstream
          ? 'This branch has no upstream yet'
          : sync!.behind === 0
            ? 'Up to date with ' + upstream
            : ''
  const pushWhy = busy
    ? 'Another git action is running'
    : noRemote
      ? 'This repository has no origin remote'
      : detached
        ? 'Switch to a branch first'
        : upstream && sync!.ahead === 0
          ? 'Nothing to push'
          : ''

  return (
    <div className="sync-controls">
      <span className="sync-state" title={upstream || undefined}>
        {label}
      </span>
      <button className="btn" type="button" aria-label="Pull" disabled={Boolean(pullWhy)} title={pullWhy || `Pull from ${upstream}`} onClick={onPull}>
        {busy === 'pull' ? 'Pulling…' : 'Pull'}
      </button>
      <button
        className="btn"
        type="button"
        aria-label={upstream ? 'Push' : 'Publish'}
        disabled={Boolean(pushWhy)}
        title={pushWhy || (upstream ? `Push to ${upstream}` : 'Publish this branch on origin')}
        onClick={onPush}
      >
        {busy === 'push' ? (upstream ? 'Pushing…' : 'Publishing…') : upstream ? 'Push' : 'Publish'}
      </button>
    </div>
  )
}
```

Los `aria-label` son fijos (`Pull`, `Push`/`Publish`) para que el nombre accesible no
cambie mientras el texto visible dice `Pulling…`/`Pushing…`.

- [ ] **Step 4: `BranchPicker.tsx`**

```tsx
import { useEffect, useState, type KeyboardEvent } from 'react'
import { client } from '../client'
import type { GitBranchRef, GitSync } from '../client/types'
import type { GitBusy } from '../store/gitActions'

/** The branch button in Project's header. Opening it fetches origin (when there is one),
 * then lists local branches, origin's branches and "New branch…". */
export function BranchPicker({
  branch,
  sync,
  busy,
  onCheckout,
  onCreate,
}: {
  branch: string
  sync: GitSync | null
  busy: GitBusy
  onCheckout(name: string): void
  onCreate(name: string): void
}) {
  const [open, setOpen] = useState(false)
  const [branches, setBranches] = useState<GitBranchRef[] | null>(null)
  const [fetchFailed, setFetchFailed] = useState(false)
  const [filter, setFilter] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const detached = Boolean(sync?.detached)

  useEffect(() => {
    if (!open) return
    let live = true
    setBranches(null)
    setFetchFailed(false)
    void (async () => {
      if (sync?.hasRemote) {
        await client.git.fetch().catch(() => live && setFetchFailed(true))
      }
      const list = await client.git.allBranches().catch(() => [] as GitBranchRef[])
      if (live) setBranches(list)
    })()
    return () => {
      live = false
    }
  }, [open, sync?.hasRemote])

  const close = () => {
    setOpen(false)
    setFilter('')
    setCreating(false)
    setName('')
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }
  const pick = (b: GitBranchRef) => {
    close()
    if (!b.current) onCheckout(b.name)
  }
  const shown = (branches ?? []).filter((b) => b.name.toLowerCase().includes(filter.trim().toLowerCase()))

  return (
    <div className="branch-picker">
      <button className="branch" type="button" aria-haspopup="menu" aria-expanded={open} disabled={Boolean(busy)} onClick={() => (open ? close() : setOpen(true))}>
        {detached ? `Detached at ${branch}` : branch}
      </button>
      {open && (
        <div className="branch-menu" role="menu" aria-label="Branches" onKeyDown={onKeyDown}>
          {fetchFailed && <p className="branch-warn">Could not reach origin; showing what is known locally</p>}
          <input autoFocus placeholder="Filter branches" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {!branches && <p className="mute">Loading branches…</p>}
          {shown.map((b) => (
            <button key={b.name} type="button" role="menuitem" className={b.current ? 'on' : b.remote ? 'remote' : ''} onClick={() => pick(b)}>
              <span>{b.name}</span>
              {b.remote && <span className="mute">remote</span>}
            </button>
          ))}
          {creating ? (
            <input
              autoFocus
              placeholder="Branch name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && name.trim()) {
                  const n = name.trim()
                  close()
                  onCreate(n)
                }
              }}
            />
          ) : (
            <button type="button" role="menuitem" className="branch-new" onClick={() => setCreating(true)}>
              New branch…
            </button>
          )}
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 5: CSS** (`index.css`, junto a `.tree-head .branch`)

```css
.branch-picker {
  position: relative;
}

.branch-picker > .branch {
  cursor: pointer;
}

.branch-menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 20;
  display: grid;
  gap: 2px;
  min-width: 260px;
  max-height: 360px;
  overflow: auto;
  padding: 4px;
  border: 1px solid var(--line-2);
  border-radius: 6px;
  background: var(--bg-2);
}

.branch-menu input {
  margin: 2px 2px 4px;
}

.branch-menu > button {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 8px;
  text-align: left;
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
}

.branch-menu > button:hover,
.branch-menu > button:focus-visible {
  background: var(--bg-3);
}

.branch-menu > button.on {
  color: var(--brass);
}

.branch-menu > button.remote {
  color: var(--text-3);
}

.branch-menu .branch-new {
  border-top: 1px solid var(--line);
  color: var(--text-2);
  font-family: var(--font);
}

.branch-warn {
  margin: 0;
  padding: 6px 8px;
  color: var(--danger);
}

.sync-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}

.sync-state {
  color: var(--text-2);
  font-family: var(--mono);
  font-size: 12px;
}
```

Mirar el estilo actual de `.tree-head .branch` y de los `input` de otros menús
(`Palette`, `GroupDialogs`) y reusar sus reglas en vez de inventar colores.

- [ ] **Step 6: Correr y verificar que pasan**

Run: `cd frontend && npx vitest run src/components/SyncControls.test.tsx src/components/BranchPicker.test.tsx && npx tsc -b && npm run lint`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add frontend/src/components/SyncControls.tsx frontend/src/components/SyncControls.test.tsx frontend/src/components/BranchPicker.tsx frontend/src/components/BranchPicker.test.tsx frontend/src/index.css
git commit -m "feat(frontend): selector de ramas y controles de pull y push (fase 6b)"
```

---

### Tarea 8: `ChangesPanel`, banner de error y montaje en Project

**Files:**
- Create: `frontend/src/components/ChangesPanel.tsx`
- Test: `frontend/src/components/ChangesPanel.test.tsx`
- Create: `frontend/src/components/GitErrorBanner.tsx`
- Modify: `frontend/src/views/Project.tsx`
- Modify: `frontend/src/views/Project.test.tsx`
- Modify: `frontend/src/index.css`

**Interfaces:**
- Consumes: `useGitActions` (tarea 6), `SyncControls`, `BranchPicker` (tarea 7), `terminal` store (`terminal.setMode`, `terminal.openTab`, `terminal.getState`), `GitChange`.
- Produces:
  - `ChangesPanel` props `{ changes: GitChange[]; busy: GitBusy; selected: string | null; onOpen(path: string): void; onCommit(paths: string[], message: string): Promise<boolean> }`
  - `GitErrorBanner` props `{ error: GitActionError; onDismiss(): void; onPull(): void }`

- [ ] **Step 1: Tests de `ChangesPanel` que fallan**

```tsx
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { GitChange } from '../client/types'
import { ChangesPanel } from './ChangesPanel'

const changes: GitChange[] = [
  { path: 'src/a.ts', kind: 'modified' },
  { path: 'src/new.ts', kind: 'added' },
  { path: 'old.ts', kind: 'deleted' },
]

function renderPanel(list = changes, busy: 'commit' | null = null, onCommit = vi.fn(async () => true)) {
  const onOpen = vi.fn()
  const view = render(<ChangesPanel changes={list} busy={busy} selected={null} onOpen={onOpen} onCommit={onCommit} />)
  return { onOpen, onCommit, view }
}

const box = (path: string) => screen.getByRole('checkbox', { name: path }) as HTMLInputElement
const commitBtn = () => screen.getByRole('button', { name: /^Commit/ }) as HTMLButtonElement
const message = () => screen.getByPlaceholderText('Commit message') as HTMLTextAreaElement

describe('ChangesPanel', () => {
  it('lists every change checked, with its kind', () => {
    renderPanel()
    expect(screen.getByText('Changes (3)')).toBeTruthy()
    expect(changes.every((c) => box(c.path).checked)).toBe(true)
    expect(screen.getByText('D')).toBeTruthy()
  })

  it('commits only the checked files with the message', async () => {
    const { onCommit } = renderPanel()
    fireEvent.click(box('src/new.ts'))
    fireEvent.change(message(), { target: { value: 'Fix a and drop old' } })
    expect(commitBtn().textContent).toBe('Commit 2 files')
    await act(async () => fireEvent.click(commitBtn()))
    expect(onCommit).toHaveBeenCalledWith(['src/a.ts', 'old.ts'], 'Fix a and drop old')
    expect(message().value).toBe('')
  })

  it('keeps the message when the commit fails', async () => {
    renderPanel(changes, null, vi.fn(async () => false))
    fireEvent.change(message(), { target: { value: 'Blocked by a hook' } })
    await act(async () => fireEvent.click(commitBtn()))
    expect(message().value).toBe('Blocked by a hook')
  })

  it('needs a message and at least one file', () => {
    renderPanel()
    expect(commitBtn().disabled).toBe(true)
    fireEvent.change(message(), { target: { value: 'msg' } })
    expect(commitBtn().disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Select none' }))
    expect(commitBtn().disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(commitBtn().textContent).toBe('Commit 3 files')
  })

  it('commits with Cmd+Enter', async () => {
    const { onCommit } = renderPanel()
    fireEvent.change(message(), { target: { value: 'Quick' } })
    await act(async () => fireEvent.keyDown(message(), { key: 'Enter', metaKey: true }))
    expect(onCommit).toHaveBeenCalled()
  })

  it('checks files that appear later and forgets ones that go away', () => {
    const { view, onCommit } = renderPanel([changes[0]])
    fireEvent.click(box('src/a.ts')) // unchecked
    view.rerender(<ChangesPanel changes={[changes[0], changes[1]]} busy={null} selected={null} onOpen={vi.fn()} onCommit={onCommit} />)
    expect(box('src/a.ts').checked).toBe(false)
    expect(box('src/new.ts').checked).toBe(true)
    expect(commitBtn().textContent).toBe('Commit 1 file')
  })

  it('opens a file and shows Committing… while busy', () => {
    const { onOpen } = renderPanel(changes, 'commit')
    fireEvent.click(screen.getByRole('button', { name: 'src/a.ts' }))
    expect(onOpen).toHaveBeenCalledWith('src/a.ts')
    expect(commitBtn().textContent).toBe('Committing…')
    expect(commitBtn().disabled).toBe(true)
  })

  it('renders nothing without changes', () => {
    renderPanel([])
    expect(screen.queryByText(/Changes \(/)).toBeNull()
  })
})
```

Run: `cd frontend && npx vitest run src/components/ChangesPanel.test.tsx`
Expected: FAIL.

- [ ] **Step 2: `ChangesPanel.tsx`**

```tsx
import { useEffect, useRef, useState } from 'react'
import type { GitChange } from '../client/types'
import type { GitBusy } from '../store/gitActions'

const MARK: Record<GitChange['kind'], string> = { modified: 'M', added: 'A', deleted: 'D' }

/** "Changes (N)": pick the files that go into a commit, write the message, commit. New
 * files come in checked; files that disappear leave the selection. */
export function ChangesPanel({
  changes,
  busy,
  selected,
  onOpen,
  onCommit,
}: {
  changes: GitChange[]
  busy: GitBusy
  selected: string | null
  onOpen(path: string): void
  onCommit(paths: string[], message: string): Promise<boolean>
}) {
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState('')
  const [open, setOpen] = useState(true)
  const known = useRef<Set<string>>(new Set())

  // Only paths still present can be unchecked; a path seen for the first time is checked.
  useEffect(() => {
    const paths = new Set(changes.map((c) => c.path))
    setUnchecked((prev) => new Set([...prev].filter((p) => paths.has(p) && known.current.has(p))))
    known.current = paths
  }, [changes])

  if (changes.length === 0) return null
  const picked = changes.filter((c) => !unchecked.has(c.path)).map((c) => c.path)
  const canCommit = !busy && picked.length > 0 && message.trim() !== ''
  const label = busy === 'commit' ? 'Committing…' : picked.length === 1 ? 'Commit 1 file' : `Commit ${picked.length} files`

  const commit = async () => {
    if (!canCommit) return
    if (await onCommit(picked, message)) setMessage('')
  }
  const toggle = (path: string) =>
    setUnchecked((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  return (
    <section className="changes-panel" aria-label="Changes">
      <button type="button" className="changes-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        Changes ({changes.length})
      </button>
      {open && (
        <>
          <div className="changes-select">
            <button type="button" className="link-btn" onClick={() => setUnchecked(new Set())}>
              Select all
            </button>
            <button type="button" className="link-btn" onClick={() => setUnchecked(new Set(changes.map((c) => c.path)))}>
              Select none
            </button>
          </div>
          <ul className="changes-list">
            {changes.map((c) => (
              <li key={c.path} className={selected === c.path ? 'on' : ''}>
                <input type="checkbox" aria-label={c.path} checked={!unchecked.has(c.path)} onChange={() => toggle(c.path)} />
                <button type="button" onClick={() => onOpen(c.path)}>
                  {c.path}
                </button>
                <span className={`git-mark ${c.kind}`}>{MARK[c.kind]}</span>
              </li>
            ))}
          </ul>
          <textarea
            placeholder="Commit message"
            value={message}
            rows={3}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void commit()
              }
            }}
          />
          <button className="btn primary" type="button" disabled={!canCommit} onClick={() => void commit()}>
            {label}
          </button>
        </>
      )}
    </section>
  )
}
```

Nota: el `aria-label` del checkbox y el nombre del botón de la ruta coinciden (`src/a.ts`);
los tests los distinguen por rol (`checkbox` vs `button`). Mirar `.git-mark` en `index.css`
para reusar los colores de M/A/D que ya usa el árbol.

- [ ] **Step 3: `GitErrorBanner.tsx`**

```tsx
import { terminal } from '../store/terminal'
import type { GitActionError } from '../store/gitActions'

const HELP: Record<string, string> = {
  diverged: 'Your branch and its upstream have diverged. Resolve it in the terminal.',
  push_rejected: 'The remote has commits you do not have. Pull first.',
}

/** The last git action's failure, with git's message and the way out. */
export function GitErrorBanner({ error, onDismiss, onPull }: { error: GitActionError; onDismiss(): void; onPull(): void }) {
  const openTerminal = () => {
    terminal.setMode('open')
    if (terminal.getState().tabs.length === 0) void terminal.openTab('')
  }
  const wantsTerminal = error.code === 'diverged' || error.code === 'git_failed'
  return (
    <div className="git-error" role="alert">
      <div>
        {HELP[error.code] && <p>{HELP[error.code]}</p>}
        <p className="mute">{error.message}</p>
      </div>
      {wantsTerminal && (
        <button className="btn" type="button" onClick={openTerminal}>
          Open terminal
        </button>
      )}
      {error.code === 'push_rejected' && (
        <button className="btn" type="button" onClick={onPull}>
          Pull
        </button>
      )}
      <button className="icon-btn" type="button" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </div>
  )
}
```

- [ ] **Step 4: Montar en `Project.tsx`**

- `const git = useGitActions()` dentro de `Project` (después de `useWorkspace()`).
- En `.tree-head`, reemplazar el `<span className="branch" …>` por:

```tsx
          <BranchPicker
            branch={gitFolder.folder.branch}
            sync={git.sync}
            busy={git.busy}
            onCheckout={(name) => void git.checkout(name)}
            onCreate={(name) => void git.createBranch(name)}
          />
          <SyncControls sync={git.sync} busy={git.busy} onPull={() => void git.pull()} onPush={() => void git.push()} />
```

  dejando Refresh y Change folder como están.
- Debajo de `.tree-head`:

```tsx
        {git.error && <GitErrorBanner error={git.error} onDismiss={git.dismissError} onPull={() => void git.pull()} />}
        <ChangesPanel
          changes={gitChanges}
          busy={git.busy}
          selected={filePath}
          onOpen={openFile}
          onCommit={(paths, message) => git.commit(paths, message)}
        />
```

  Mantener la sección "Deleted" actual del árbol (sigue sirviendo para abrir el diff de un
  borrado).

- [ ] **Step 5: Tests de integración en `Project.test.tsx`** (sumar)

```tsx
describe('Project git actions (6b)', () => {
  it('commits the picked changes from the Changes panel', async () => {
    const { client } = await bootWith((c) => {
      c.git.status.mockResolvedValue({ staged: [], unstaged: [], untracked: [], changes: [
        { path: 'src/a.ts', kind: 'modified' },
        { path: 'src/b.ts', kind: 'modified' },
      ] })
    })
    await screen.findByText('Changes (2)')
    fireEvent.click(screen.getByRole('checkbox', { name: 'src/b.ts' }))
    fireEvent.change(screen.getByPlaceholderText('Commit message'), { target: { value: 'Fix a' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Commit 1 file' })))
    expect(client.git.commit).toHaveBeenCalledWith(['src/a.ts'], 'Fix a')
    expect(await screen.findByText('Committed 1 file')).toBeTruthy()
  })

  it('shows the diverged banner and opens the terminal from it', async () => {
    const { client } = await bootWith((c) => {
      c.git.sync.mockResolvedValue({ upstream: 'origin/main', ahead: 1, behind: 1, detached: false, hasRemote: true })
      c.git.pull.mockRejectedValue(new ApiError('diverged', 'Not possible to fast-forward, aborting.'))
    })
    await screen.findByText('↑1 ↓1')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Pull' })))
    expect(await screen.findByText('Your branch and its upstream have diverged. Resolve it in the terminal.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open terminal' }))
    const { terminal } = await import('../store/terminal')
    await waitFor(() => expect(terminal.getState().mode).toBe('open'))
    expect(client.terminal.open).toHaveBeenCalledWith('', 80, 24)
  })

  it('switches branch from the picker', async () => {
    const { client } = await bootWith(() => {})
    fireEvent.click(await screen.findByRole('button', { name: 'main' }))
    await act(async () => fireEvent.click(await screen.findByRole('menuitem', { name: /develop/ })))
    expect(client.git.checkout).toHaveBeenCalledWith('develop')
    expect(await screen.findByText('Switched to develop')).toBeTruthy()
  })
})
```

- [ ] **Step 6: CSS** (`index.css`)

```css
.changes-panel {
  display: grid;
  gap: 6px;
  padding: 8px 12px 12px;
  border-bottom: 1px solid var(--line);
}

.changes-head {
  justify-self: start;
  color: var(--text-2);
  font-size: 12px;
  font-weight: 600;
}

.changes-select {
  display: flex;
  gap: 10px;
  font-size: 12px;
}

.changes-list {
  display: grid;
  gap: 1px;
  max-height: 200px;
  overflow: auto;
  margin: 0;
  padding: 0;
  list-style: none;
}

.changes-list li {
  display: grid;
  grid-template-columns: 16px 1fr auto;
  align-items: center;
  gap: 6px;
  padding: 2px 4px;
  border-radius: 4px;
}

.changes-list li.on {
  background: var(--bg-2);
}

.changes-list li > button {
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
}

.changes-panel textarea {
  resize: vertical;
}

.git-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 8px 12px 0;
  padding: 8px 10px;
  border: 1px solid var(--danger);
  border-radius: 6px;
  color: var(--text);
}

.git-error > div {
  flex: 1;
}

.git-error p {
  margin: 0;
}
```

Reusar `.link-btn` si existe; si no, estilarlo como texto (`color: var(--text-2)`,
subrayado al hover). Mirar cómo se ven los textarea de `Conversation` y copiar su estilo.

- [ ] **Step 7: Correr todo**

Run: `cd frontend && npx tsc -b && npx vitest run && npm run lint`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add frontend/src/components/ChangesPanel.tsx frontend/src/components/ChangesPanel.test.tsx frontend/src/components/GitErrorBanner.tsx frontend/src/views/Project.tsx frontend/src/views/Project.test.tsx frontend/src/index.css
git commit -m "feat(frontend): panel de cambios con commit por archivos y banner de errores de git (fase 6b)"
```

---

### Tarea 9: docs y verificación en la desktop real

**Files:**
- Modify: `docs/ROADMAP.md`
- Modify: `docs/PENDIENTES.md`

- [ ] **Step 1: `docs/ROADMAP.md`**

Fila de la 6b:

```markdown
| 6b | Acciones de git desde teamup (cambiar de rama, pull, commit, push) | ✅ Hecha | `fase-6b-git`, ver `docs/superpowers/specs/2026-09-29-git-desde-teamup-design.md` |
```

En "### Fase 6 — Agentes", reemplazar la línea de la 6b por:

```markdown
- **6b — Acciones de git.** ✅ Hecha. En Project: selector de ramas (locales y de origin,
  crear rama), `↑N ↓N`, Pull solo avance rápido, Push/Publish y panel de cambios con commit
  por archivos. Todo con el `git` del sistema; conflictos y rebase van a la terminal.
```

y a la línea de la 6c sumarle: `Candidato: que los push aparezcan en Activity y el Overview.`

- [ ] **Step 2: `docs/PENDIENTES.md`**, en "## 3. Para próximas fases", después del bloque de la 6a:

```markdown
Anotados al diseñar la fase 6b (`docs/superpowers/specs/2026-09-29-git-desde-teamup-design.md`):

- [ ] **Pull requests desde teamup:** crear el PR de la rama actual en GitHub.
- [ ] **Ramas y tareas:** usar `tasks.branch` para crear la rama de una tarea o mostrarla.
- [ ] **Descartar cambios de un archivo** y deshacer el último commit.
```

- [ ] **Step 3: Tests completos**

Run:
```bash
cd desktop && go vet ./... && go test ./... && GOOS=windows go vet ./internal/...
cd ../frontend && npx tsc -b && npx vitest run && npm run lint
```
Expected: todo PASS.

- [ ] **Step 4: Rebuild y relanzar la desktop**

```bash
desktop/scripts/build-frontend.sh
(cd desktop && go run ./cmd/teamup)
```

(Postgres y el server siguen corriendo; esta fase no toca el server.)

- [ ] **Step 5: Verificar "Terminado cuando" del spec** en un repo de GitHub vinculado, uno
por uno (el humano puede hacerlo y reportar). Anotar cualquier criterio que no pase y
corregirlo antes de cerrar.

- [ ] **Step 6: Commit**

```bash
git add docs/ROADMAP.md docs/PENDIENTES.md
git commit -m "docs: roadmap y pendientes con la 6b hecha"
```

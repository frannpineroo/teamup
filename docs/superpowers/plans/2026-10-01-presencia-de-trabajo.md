# Presencia de trabajo y push en Activity (fase 6c) — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el equipo vea "Working on #12 with Claude Code" mientras alguien tiene abierta
una pestaña de terminal ligada a una tarea, y que cada push hecho desde la clone vinculada
aparezca una vez en Activity y el Overview.

**Architecture:** el desktop suma `taskId` a las pestañas de `termsvc`, y el frontend, que ya
publica la presencia, la pasa a `working` mientras haya una pestaña de tarea viva. Para los
push, `gitsvc.Pushes` lee el reflog de `origin/*` con el `git` del sistema y un cursor en el
SQLite local. El bridge convierte cada push nuevo en un op `git.push` del outbox. El server
valida ese op y lo narra como evento `git.pushed`, y `deriveEvent` del frontend replica la
narración.

**Tech Stack:** Go 1.27 (server y desktop), `git` del sistema, SQLite (`modernc.org/sqlite`),
Postgres 16, Wails v3; React 19, Vitest.

**Spec:** [`docs/superpowers/specs/2026-10-01-presencia-de-trabajo-design.md`](../specs/2026-10-01-presencia-de-trabajo-design.md)

## Global Constraints

- Rama `fase-6c-presencia`. Un commit local por tarea. No push, no merge.
- La presencia nunca va al oplog ni a Postgres. `git.push` no crea tablas ni migraciones en Postgres.
- `store.Store` tiene dos implementaciones: todo cambio en `memstore` va también en `pgstore`, y las dos pasan `storetest`.
- `shared/api.md` y `shared/entities.md` cambian en la misma tarea que el código que describen.
- Id del op: `push_` + los primeros 32 hex de `sha256(workspaceId + "\x00" + ref + "\x00" + headSha + "\x00" + <unix>)`.
- Validación de `git.push`: actor `user`, `branch` no vacío e igual a `entityId`, `headSha` de 40 hex en minúscula, `commits >= 0`; si no, `invalid`.
- Texto del evento: `published branch <b>` | `force-pushed to <b>` | `pushed 1 commit to <b>` | `pushed <n> commits to <b>`. `taskId` solo si exactamente una tarea tiene `branch == b`.
- La primera lectura de una clone (sin cursor) no emite. Fallar al leer el reflog se loguea y no emite; nunca hay banner.
- Título de pestaña con tarea: `#<seq> · <CLI>`, o `#<seq>` con Shell. Activity: `"Working on " + título.replace(" · ", " with ")`.
- Textos de UI en inglés; comentarios de código en inglés; docs en español.
- Tests de git aislados de la config del desarrollador (`GIT_CONFIG_GLOBAL` temporal y `GIT_CONFIG_NOSYSTEM=1`), como en la 6b.
- Métodos exportados de `Bridge` = métodos de Wails: no sumar métodos exportados que no estén en `BridgeApi` (`TestMethodSetMatchesBridgeApi`).

## Review Focus

- **Varios push en el mismo segundo** (lo normal con un agente o un script): cada uno se emite una vez. Test en la tarea 2 (`TestPushesSameSecond`).
- **Force push de vuelta a un sha ya pusheado**: cuenta como push nuevo, porque el id incluye la fecha. Test en la tarea 4 (dos ids distintos).
- **Volver el foco muchas veces sin push nuevo**: no se re-encola nada. Test en la tarea 4 (`TestPushScanIsIdempotent`).
- **Pestaña de tarea cuya tarea se borró o no está en el snapshot**: no publica `working` con una tarea fantasma. Test en la tarea 7.
- **Recarga del frontend con la pestaña de tarea viva**: `list()` trae `taskId` y la presencia se recupera. Test en la tarea 5 (`List()` con `TaskID`) y en la tarea 7 (pestaña restaurada).

---

### Task 1: op `git.push` y evento `git.pushed` en el server

**Files:**
- Modify: `server/internal/domain/op.go`
- Create: `server/internal/ops/git.go`
- Modify: `server/internal/ops/apply.go`, `server/internal/ops/events.go`
- Modify: `server/internal/store/store.go` (interfaz `Tx`)
- Modify: `server/internal/store/memstore/tx.go`, `server/internal/store/pgstore/tx.go`
- Modify: `server/internal/store/storetest/storetest.go`
- Test: `server/internal/ops/git_test.go`
- Modify: `shared/api.md`, `shared/entities.md`

**Interfaces:**
- Produces: `domain.OpGitPush OpKind = "git.push"` con `EntityType() == "branch"`;
  `store.Tx.TaskIDsByBranch(ctx context.Context, branch string) ([]string, error)` (tareas del
  workspace de la transacción, sin orden garantizado); evento `verb: "git.pushed"`, payload
  `{branch, headSha, commits}`.

- [ ] **Step 1: test de storetest para `TaskIDsByBranch`**

En `storetest.go`, al final de `testApply` (antes del cierre de la función), sumar:

```go
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		for i, b := range []string{"feat/x", "feat/y", "feat/y"} {
			seq, err := tx.NextTaskSeq(ctx)
			if err != nil {
				return err
			}
			id := fmt.Sprintf("tb%d", i)
			if err := tx.PutTask(ctx, &domain.Task{ID: id, WorkspaceID: "w1", Seq: seq, Title: id, Status: domain.TaskBacklog,
				Branch: domain.Ptr(b), CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}); err != nil {
				return err
			}
		}
		x, err := tx.TaskIDsByBranch(ctx, "feat/x")
		if err != nil || len(x) != 1 || x[0] != "tb0" {
			t.Fatalf("feat/x = %v, %v", x, err)
		}
		y, _ := tx.TaskIDsByBranch(ctx, "feat/y")
		none, _ := tx.TaskIDsByBranch(ctx, "nope")
		if len(y) != 2 || len(none) != 0 {
			t.Fatalf("feat/y = %v, nope = %v", y, none)
		}
		return nil
	}))
	must(t, s.Apply(ctx, "w2", func(ctx context.Context, tx store.Tx) error {
		other, _ := tx.TaskIDsByBranch(ctx, "feat/x")
		if len(other) != 0 {
			t.Fatalf("w2 sees w1's tasks: %v", other)
		}
		return nil
	}))
```

(Sumar `"fmt"` a los imports si falta.)

- [ ] **Step 2: correr y ver que no compila**

Run: `cd server && go test ./internal/store/...`
Expected: FAIL, `tx.TaskIDsByBranch undefined`.

- [ ] **Step 3: implementar `TaskIDsByBranch`**

`store.go`, en `Tx` junto a `GetTask`:

```go
	// TaskIDsByBranch returns the ids of this workspace's tasks whose branch is branch.
	TaskIDsByBranch(ctx context.Context, branch string) ([]string, error)
```

`memstore/tx.go`, después de `GetTask`:

```go
func (t *memTx) TaskIDsByBranch(_ context.Context, branch string) ([]string, error) {
	var ids []string
	for id, task := range t.d.tasks {
		if task.Branch != nil && *task.Branch == branch {
			ids = append(ids, id)
		}
	}
	return ids, nil
}
```

`pgstore/tx.go`, después de `GetTask`:

```go
func (t *pgTx) TaskIDsByBranch(ctx context.Context, branch string) ([]string, error) {
	rows, err := t.tx.Query(ctx, `select id from tasks where workspace_id = $1 and branch = $2`, t.workspaceID, branch)
	if err != nil {
		return nil, wrap(err, "tasks by branch %q", branch)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
```

- [ ] **Step 4: correr storetest**

Run: `cd server && go test ./internal/store/...` (y con `TEAMUP_TEST_DB_URL` cargado desde `../.env` para pgstore: `set -a; source ../.env; set +a; TEAMUP_TEST_DB_URL=$TEAMUP_DB_URL go test ./internal/store/...` si `.env` no define `TEAMUP_TEST_DB_URL`).
Expected: PASS.

- [ ] **Step 5: tests del op y del evento**

Crear `server/internal/ops/git_test.go`:

```go
package ops_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

const sha = "0123456789abcdef0123456789abcdef01234567"

func pushOp(id, branch, payload string) domain.Op {
	return domain.Op{ID: id, Op: domain.OpGitPush, EntityID: branch, Payload: json.RawMessage(payload)}
}

func eventOf(t *testing.T, st interface {
	Snapshot(context.Context, string, string) (*domain.Snapshot, error)
}, id string) domain.Event {
	t.Helper()
	snap, err := st.Snapshot(context.Background(), testfixture.WorkspaceID, testfixture.DefaultUserID)
	if err != nil {
		t.Fatal(err)
	}
	for _, ev := range snap.Events {
		if ev.ID == "ev_"+id {
			return ev
		}
	}
	t.Fatalf("no event for %s", id)
	return domain.Event{}
}

func TestGitPushEventTexts(t *testing.T) {
	cases := []struct{ payload, want string }{
		{`{"branch":"main","headSha":"` + sha + `","commits":1}`, "pushed 1 commit to main"},
		{`{"branch":"main","headSha":"` + sha + `","commits":3}`, "pushed 3 commits to main"},
		{`{"branch":"main","headSha":"` + sha + `","commits":0,"forced":true}`, "force-pushed to main"},
		{`{"branch":"main","headSha":"` + sha + `","commits":0,"newBranch":true}`, "published branch main"},
	}
	for i, c := range cases {
		st := seeded(t)
		id := "push_" + string(rune('a'+i))
		applied, _ := apply(t, st, testfixture.DefaultUserID, pushOp(id, "main", c.payload))
		if applied[0].EntityType != "branch" {
			t.Fatalf("entityType = %q", applied[0].EntityType)
		}
		ev := eventOf(t, st, id)
		if ev.Verb != "git.pushed" || ev.Text != c.want || ev.TaskID != nil {
			t.Fatalf("event = %+v, want %q", ev, c.want)
		}
		if ev.Payload["branch"] != "main" || ev.Payload["headSha"] != sha {
			t.Fatalf("payload = %v", ev.Payload)
		}
	}
}

func TestGitPushEventLinksTheOnlyTaskOnTheBranch(t *testing.T) {
	st := seeded(t)
	apply(t, st, testfixture.DefaultUserID,
		domain.Op{ID: "op-t1", Op: domain.OpTaskCreate, EntityID: "t-one", Payload: json.RawMessage(`{"title":"One","branch":"feat/one"}`)},
		domain.Op{ID: "op-t2", Op: domain.OpTaskCreate, EntityID: "t-two", Payload: json.RawMessage(`{"title":"Two","branch":"feat/two"}`)},
		domain.Op{ID: "op-t3", Op: domain.OpTaskCreate, EntityID: "t-three", Payload: json.RawMessage(`{"title":"Three","branch":"feat/two"}`)},
	)
	apply(t, st, testfixture.DefaultUserID,
		pushOp("push_one", "feat/one", `{"branch":"feat/one","headSha":"`+sha+`","commits":2}`),
		pushOp("push_two", "feat/two", `{"branch":"feat/two","headSha":"`+sha+`","commits":2}`),
		pushOp("push_none", "feat/none", `{"branch":"feat/none","headSha":"`+sha+`","commits":2}`),
	)
	if ev := eventOf(t, st, "push_one"); ev.TaskID == nil || *ev.TaskID != "t-one" {
		t.Fatalf("one task: %+v", ev.TaskID)
	}
	if ev := eventOf(t, st, "push_two"); ev.TaskID != nil {
		t.Fatalf("two tasks must not link: %v", *ev.TaskID)
	}
	if ev := eventOf(t, st, "push_none"); ev.TaskID != nil {
		t.Fatalf("no task must not link: %v", *ev.TaskID)
	}
}

func TestGitPushValidation(t *testing.T) {
	bad := []domain.Op{
		pushOp("p1", "main", `{"branch":"","headSha":"`+sha+`","commits":1}`),
		pushOp("p2", "main", `{"branch":"other","headSha":"`+sha+`","commits":1}`),
		pushOp("p3", "main", `{"branch":"main","headSha":"abc","commits":1}`),
		pushOp("p4", "main", `{"branch":"main","headSha":"`+sha[:39]+`G","commits":1}`),
		pushOp("p5", "main", `{"branch":"main","headSha":"`+sha+`","commits":-1}`),
	}
	for _, op := range bad {
		st := seeded(t)
		_, _, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, testfixture.DefaultUserID, domain.ActorUser, "web", []domain.Op{op})
		if !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("%s: err = %v, want invalid", op.ID, err)
		}
	}
	st := seeded(t)
	_, _, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, testfixture.DefaultUserID, domain.ActorAgent, "web",
		[]domain.Op{pushOp("p6", "main", `{"branch":"main","headSha":"`+sha+`","commits":1}`)})
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("agent actor: err = %v, want invalid", err)
	}
}
```

Si `ApplyBatch` con `domain.ActorAgent` y un id de usuario falla antes por membresía, el caso
del actor agente se queda igual: lo que importa es que nunca se acepte.

- [ ] **Step 6: correr y ver que falla**

Run: `cd server && go test ./internal/ops/ -run GitPush`
Expected: FAIL, `undefined: domain.OpGitPush`.

- [ ] **Step 7: implementar el op**

`domain/op.go`: constante `OpGitPush OpKind = "git.push"` en un bloque propio después de los
agent run, sumarla al final de `AllOpKinds`, y en `EntityType()`:

```go
	case OpGitPush:
		return "branch"
```

Crear `server/internal/ops/git.go`:

```go
package ops

import (
	"context"
	"fmt"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// gitPushPayload is what the desktop reports after reading a push from the clone's
// reflog. Nothing is stored besides the op and its event.
type gitPushPayload struct {
	Branch    string `json:"branch"`
	HeadSha   string `json:"headSha"`
	Commits   int    `json:"commits"`
	Forced    bool   `json:"forced"`
	NewBranch bool   `json:"newBranch"`
}

func applyGitPush(_ context.Context, _ store.Tx, op *domain.Op, _ time.Time) error {
	if op.ActorKind != domain.ActorUser {
		return fmt.Errorf("%w: only people push", ErrInvalid)
	}
	var p gitPushPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.Branch == "" || p.Branch != op.EntityID {
		return fmt.Errorf("%w: branch must match entityId", ErrInvalid)
	}
	if !isSHA(p.HeadSha) {
		return fmt.Errorf("%w: headSha must be 40 hex characters", ErrInvalid)
	}
	if p.Commits < 0 {
		return fmt.Errorf("%w: commits cannot be negative", ErrInvalid)
	}
	return nil
}

func isSHA(s string) bool {
	if len(s) != 40 {
		return false
	}
	for _, c := range s {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

func pushText(p gitPushPayload) string {
	switch {
	case p.NewBranch:
		return "published branch " + p.Branch
	case p.Forced:
		return "force-pushed to " + p.Branch
	case p.Commits == 1:
		return "pushed 1 commit to " + p.Branch
	default:
		return fmt.Sprintf("pushed %d commits to %s", p.Commits, p.Branch)
	}
}
```

`apply.go`, antes del `default`:

```go
	case domain.OpGitPush:
		return applyGitPush(ctx, tx, op, now)
```

`events.go`, antes del `default`:

```go
	case domain.OpGitPush:
		var p gitPushPayload
		if err := decode(op, &p); err != nil {
			return nil, err
		}
		base.Verb = "git.pushed"
		base.Text = pushText(p)
		base.Payload = map[string]any{"branch": p.Branch, "headSha": p.HeadSha, "commits": p.Commits}
		ids, err := tx.TaskIDsByBranch(ctx, p.Branch)
		if err != nil {
			return nil, err
		}
		if len(ids) == 1 {
			base.TaskID = domain.Ptr(ids[0])
		}
		return base, nil
```

Ojo con el tipo de `commits` en el payload al releerlo de Postgres (jsonb lo devuelve como
`float64`): el test de memstore compara `branch` y `headSha`, que son strings.

- [ ] **Step 8: correr los tests del server**

Run: `cd server && go test ./...`
Expected: PASS. Si hay un test que recorre `AllOpKinds` y exige que cada op tenga
`EntityType` o un caso en `applyOp`, ya queda cubierto.

- [ ] **Step 9: specs normativas**

`shared/api.md`:
- En la tabla de ops, después de `agent.run.update`:
  `| \`git.push\` | branch | \`branch\`, \`headSha\`, \`commits\`, \`forced?\`, \`newBranch?\` (phase 6c; sent by the desktop for each push read from the clone's reflog) |`
- Debajo de la tabla, en el párrafo de validación, sumar: "`git.push` requires `actorKind: user`, `branch` equal to `entityId`, a 40-character lowercase hex `headSha` and `commits >= 0`; otherwise `invalid`. It changes no entity; it only derives a `git.pushed` event, linked to a task when exactly one task has that `branch`."
- En las reglas del canal WS, la frase "Task, checklist, review and `agent.run` ops are visible to every workspace member." pasa a "Task, checklist, review, `agent.run` and `git.push` ops are visible to every workspace member."

`shared/entities.md`, en Events: la nota de `verb` pasa a `` e.g. `task.created`, `file.accepted`, `git.pushed` ``.

- [ ] **Step 10: commit**

```bash
git add server shared
git commit -m "feat(server): op git.push y evento git.pushed ligado a la tarea de la rama (fase 6c)"
```

---

### Task 2: `gitsvc.Pushes` lee los push del reflog

**Files:**
- Create: `desktop/internal/gitsvc/pushes.go`
- Test: `desktop/internal/gitsvc/pushes_test.go`

**Interfaces:**
- Produces:

```go
type Cursor struct {
	SHA string
	At  time.Time
}

type Push struct {
	Ref       string    // refs/remotes/origin/<branch>
	Branch    string    // <branch>
	HeadSHA   string
	Commits   int
	Forced    bool
	NewBranch bool
	At        time.Time // reflog time, second precision
}

func (s *Service) Pushes(ctx context.Context, since map[string]Cursor) ([]Push, map[string]Cursor, error)
```

`since` y el mapa devuelto van indexados por ref completa (`refs/remotes/origin/main`).
Con `since` vacío devuelve los cursores y ningún push (punto de partida). Los push salen
ordenados de más viejo a más nuevo dentro de cada ref.

- [ ] **Step 1: tests**

Crear `desktop/internal/gitsvc/pushes_test.go` (reusa `remoteAndClones`, `commitIn`, `gitIn` y
`open` de los tests existentes del paquete):

```go
package gitsvc_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

func pushes(t *testing.T, s *gitsvc.Service, since map[string]gitsvc.Cursor) ([]gitsvc.Push, map[string]gitsvc.Cursor) {
	t.Helper()
	got, next, err := s.Pushes(ctx, since)
	if err != nil {
		t.Fatal(err)
	}
	return got, next
}

func TestPushesBaselineEmitsNothing(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	commitIn(t, a, "a.txt", "a\n", "a1")
	gitIn(t, a, "push")
	got, next := pushes(t, open(t, a), nil)
	if len(got) != 0 {
		t.Fatalf("baseline emitted %+v", got)
	}
	if c, ok := next["refs/remotes/origin/main"]; !ok || c.SHA != gitIn(t, a, "rev-parse", "HEAD") {
		t.Fatalf("cursor = %+v", next)
	}
	if _, ok := next["refs/remotes/origin/HEAD"]; ok {
		t.Fatal("origin/HEAD must be skipped")
	}
}

func TestPushesCountsCommits(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	s := open(t, a)
	_, since := pushes(t, s, nil)
	commitIn(t, a, "a.txt", "a\n", "a1")
	commitIn(t, a, "b.txt", "b\n", "a2")
	gitIn(t, a, "push")
	got, next := pushes(t, s, since)
	if len(got) != 1 {
		t.Fatalf("got %+v", got)
	}
	p := got[0]
	if p.Branch != "main" || p.Ref != "refs/remotes/origin/main" || p.Commits != 2 || p.Forced || p.NewBranch ||
		p.HeadSHA != gitIn(t, a, "rev-parse", "HEAD") || p.At.IsZero() {
		t.Fatalf("push = %+v", p)
	}
	if again, _ := pushes(t, s, next); len(again) != 0 {
		t.Fatalf("re-read emitted %+v", again)
	}
}

func TestPushesSameSecond(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	s := open(t, a)
	_, since := pushes(t, s, nil)
	commitIn(t, a, "a.txt", "a\n", "a1")
	gitIn(t, a, "push")
	_, since = pushes(t, s, since)
	commitIn(t, a, "b.txt", "b\n", "a2")
	gitIn(t, a, "push")
	commitIn(t, a, "c.txt", "c\n", "a3")
	gitIn(t, a, "push")
	got, _ := pushes(t, s, since)
	if len(got) != 2 || got[0].Commits != 1 || got[1].Commits != 1 || got[0].HeadSHA == got[1].HeadSHA {
		t.Fatalf("got %+v (two pushes, oldest first)", got)
	}
}

func TestPushesNewBranchAndForce(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	s := open(t, a)
	_, since := pushes(t, s, nil)
	gitIn(t, a, "switch", "-c", "feat")
	commitIn(t, a, "f.txt", "f\n", "f1")
	gitIn(t, a, "push", "-u", "origin", "feat")
	gitIn(t, a, "switch", "main")
	commitIn(t, a, "m.txt", "m\n", "m1")
	gitIn(t, a, "push")
	gitIn(t, a, "reset", "--hard", "HEAD~1")
	commitIn(t, a, "m.txt", "other\n", "m1 again")
	gitIn(t, a, "push", "--force")
	got, _ := pushes(t, s, since)
	byBranch := map[string][]gitsvc.Push{}
	for _, p := range got {
		byBranch[p.Branch] = append(byBranch[p.Branch], p)
	}
	if f := byBranch["feat"]; len(f) != 1 || !f[0].NewBranch || f[0].Commits != 0 {
		t.Fatalf("feat = %+v", f)
	}
	if m := byBranch["main"]; len(m) != 2 || m[0].Forced || m[0].Commits != 1 || !m[1].Forced || m[1].Commits != 0 {
		t.Fatalf("main = %+v", m)
	}
}

func TestPushesIgnoresFetchAndDelete(t *testing.T) {
	_, a, b := remoteAndClones(t)
	s := open(t, a)
	gitIn(t, a, "push", "origin", "main:gone")
	_, since := pushes(t, s, nil)
	gitIn(t, a, "push", "origin", "--delete", "gone")
	commitIn(t, b, "b.txt", "b\n", "from b")
	gitIn(t, b, "push")
	gitIn(t, a, "fetch")
	if got, _ := pushes(t, s, since); len(got) != 0 {
		t.Fatalf("got %+v (fetch and delete are not pushes)", got)
	}
}

func TestPushesWithoutReflogOrRemote(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	gitIn(t, a, "config", "core.logAllRefUpdates", "false")
	// git keeps appending to reflog files that exist, so remove them.
	if err := os.RemoveAll(filepath.Join(a, ".git", "logs")); err != nil {
		t.Fatal(err)
	}
	s := open(t, a)
	_, since := pushes(t, s, nil)
	commitIn(t, a, "a.txt", "a\n", "a1")
	gitIn(t, a, "push")
	if got, _ := pushes(t, s, since); len(got) != 0 {
		t.Fatalf("got %+v without a reflog", got)
	}
	solo := newRepo(t, map[string]string{"x.txt": "x\n"})
	if got, next, err := open(t, solo).Pushes(ctx, nil); err != nil || len(got) != 0 || len(next) != 0 {
		t.Fatalf("no origin = %+v %+v %v", got, next, err)
	}
}
```

- [ ] **Step 2: correr y ver que falla**

Run: `cd desktop && go test ./internal/gitsvc/ -run Pushes`
Expected: FAIL, `s.Pushes undefined`.

- [ ] **Step 3: implementar**

Crear `desktop/internal/gitsvc/pushes.go`:

```go
package gitsvc

import (
	"context"
	"errors"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// Cursor is the newest reflog entry of a ref already seen, push or not. Several pushes in
// the same second share a timestamp, so the entry (sha and time) is the cursor, not the
// time alone.
type Cursor struct {
	SHA string
	At  time.Time
}

// Push is one "update by push" entry of a remote-tracking ref's reflog.
type Push struct {
	Ref       string
	Branch    string
	HeadSHA   string
	Commits   int
	Forced    bool
	NewBranch bool
	At        time.Time
}

type reflogEntry struct {
	sha  string
	at   time.Time
	push bool
}

const remotePrefix = "refs/remotes/origin/"

// Pushes reads the pushes made from this clone since the given cursors, oldest first per
// ref, and returns the new cursors. A ref without a cursor only gets one: the first read
// of a clone is a baseline and emits nothing.
func (s *Service) Pushes(ctx context.Context, since map[string]Cursor) ([]Push, map[string]Cursor, error) {
	out, stderr, err := s.run(ctx, localTimeout, "for-each-ref", "--format=%(refname)", remotePrefix)
	if err != nil {
		return nil, nil, gitFailure("reflog", out, stderr, err, nil)
	}
	next := map[string]Cursor{}
	var all []Push
	for _, ref := range strings.Fields(out) {
		if ref == remotePrefix+"HEAD" {
			continue
		}
		entries, err := s.reflog(ctx, ref)
		if err != nil {
			return nil, nil, err
		}
		if len(entries) == 0 {
			continue
		}
		next[ref] = Cursor{SHA: entries[0].sha, At: entries[0].at}
		cur, ok := since[ref]
		if !ok {
			continue
		}
		fresh := newerThan(entries, cur)
		for i := len(fresh) - 1; i >= 0; i-- {
			e := fresh[i]
			if !e.push {
				continue
			}
			p := Push{Ref: ref, Branch: strings.TrimPrefix(ref, remotePrefix), HeadSHA: e.sha, At: e.at}
			if prev := previous(entries, e); prev == "" {
				p.NewBranch = true
			} else if !s.isAncestor(ctx, prev, e.sha) {
				p.Forced = true
			} else {
				p.Commits = s.countBetween(ctx, prev, e.sha)
			}
			all = append(all, p)
		}
	}
	return all, next, nil
}

// reflog returns a ref's entries, newest first. A ref without a reflog has none.
func (s *Service) reflog(ctx context.Context, ref string) ([]reflogEntry, error) {
	out, stderr, err := s.run(ctx, localTimeout, "reflog", "show", "--date=unix", "--format=%H%x09%gd%x09%gs", ref, "--")
	if err != nil {
		return nil, gitFailure("reflog", out, stderr, err, nil)
	}
	var entries []reflogEntry
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		parts := strings.SplitN(line, "\t", 3)
		if len(parts) != 3 {
			continue
		}
		open, close := strings.LastIndex(parts[1], "@{"), strings.LastIndex(parts[1], "}")
		if open < 0 || close < open {
			continue
		}
		unix, err := strconv.ParseInt(parts[1][open+2:close], 10, 64)
		if err != nil {
			continue
		}
		entries = append(entries, reflogEntry{sha: parts[0], at: time.Unix(unix, 0).UTC(), push: parts[2] == "update by push"})
	}
	return entries, nil
}

// newerThan is the entries above the cursor's entry, or, when that entry was pruned, the
// entries after the cursor's time.
func newerThan(entries []reflogEntry, cur Cursor) []reflogEntry {
	for i, e := range entries {
		if e.sha == cur.SHA && e.at.Equal(cur.At) {
			return entries[:i]
		}
	}
	var out []reflogEntry
	for _, e := range entries {
		if e.at.After(cur.At) {
			out = append(out, e)
		}
	}
	return out
}

// previous is the ref's value before entry e: the next older entry, or "" when e is the
// oldest one (the ref was created by that push).
func previous(entries []reflogEntry, e reflogEntry) string {
	for i := range entries {
		if entries[i] == e && i+1 < len(entries) {
			return entries[i+1].sha
		}
	}
	return ""
}

func (s *Service) isAncestor(ctx context.Context, old, new string) bool {
	_, _, err := s.run(ctx, localTimeout, "merge-base", "--is-ancestor", old, new)
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return false
	}
	return err == nil
}

func (s *Service) countBetween(ctx context.Context, old, new string) int {
	out, _, err := s.run(ctx, localTimeout, "rev-list", "--count", old+".."+new)
	if err != nil {
		return 0
	}
	n, _ := strconv.Atoi(strings.TrimSpace(out))
	return n
}
```

`previous` compara entradas por valor: dos entradas idénticas (mismo sha, misma fecha, mismo
tipo) en un mismo reflog no pasan en la práctica. Si el `reflog show` de una ref sin reflog
termina con error en la versión de git instalada, devolver `nil, nil` cuando la salida esté
vacía en lugar de error, y que `TestPushesWithoutReflogOrRemote` lo cubra.

- [ ] **Step 4: correr**

Run: `cd desktop && go test ./internal/gitsvc/`
Expected: PASS.

- [ ] **Step 5: commit**

```bash
git add desktop/internal/gitsvc
git commit -m "feat(desktop): gitsvc.Pushes lee los push del reflog de origin (fase 6c)"
```

---

### Task 3: cursor de push en el SQLite local

**Files:**
- Modify: `desktop/internal/localstore/store.go`, `desktop/internal/localstore/sqlite.go`
- Test: `desktop/internal/localstore/sqlite_test.go`
- Modify: `shared/entities.md`, `AGENTS.md`

**Interfaces:**
- Produces (localstore no importa gitsvc; tipo propio):

```go
type PushCursor struct {
	SHA string
	At  time.Time
}

// PushCursors returns the push cursors of a workspace's linked clone, by ref; empty when
// the clone has not been read yet.
PushCursors(ctx context.Context, workspaceID string) (map[string]PushCursor, error)
// SavePushCursors upserts them.
SavePushCursors(ctx context.Context, workspaceID string, cursors map[string]PushCursor) error
```

- Además, `SetWorkspaceFolder` borra los cursores del workspace cuando la ruta
  cambia, así una clone nueva toma su propio punto de partida.

- [ ] **Step 1: test**

En `sqlite_test.go` (usa el helper que ya abre un `SQLite` temporal en ese archivo; si se
llama distinto, usar ese):

```go
func TestPushCursors(t *testing.T) {
	st := openTemp(t)
	got, err := st.PushCursors(ctx, "ws")
	if err != nil || len(got) != 0 {
		t.Fatalf("empty = %v, %v", got, err)
	}
	at := time.Unix(1790000000, 0).UTC()
	want := map[string]localstore.PushCursor{
		"refs/remotes/origin/main": {SHA: "aaa", At: at},
		"refs/remotes/origin/feat": {SHA: "bbb", At: at.Add(time.Second)},
	}
	if err := st.SavePushCursors(ctx, "ws", want); err != nil {
		t.Fatal(err)
	}
	if err := st.SavePushCursors(ctx, "ws", map[string]localstore.PushCursor{"refs/remotes/origin/main": {SHA: "ccc", At: at}}); err != nil {
		t.Fatal(err)
	}
	got, _ = st.PushCursors(ctx, "ws")
	if got["refs/remotes/origin/main"].SHA != "ccc" || !got["refs/remotes/origin/feat"].At.Equal(at.Add(time.Second)) || len(got) != 2 {
		t.Fatalf("got %v", got)
	}
	if other, _ := st.PushCursors(ctx, "ws2"); len(other) != 0 {
		t.Fatalf("ws2 = %v", other)
	}
	if err := st.SetWorkspaceFolder(ctx, "ws", "/a"); err != nil {
		t.Fatal(err)
	}
	if err := st.SavePushCursors(ctx, "ws", want); err != nil {
		t.Fatal(err)
	}
	_ = st.SetWorkspaceFolder(ctx, "ws", "/a")
	if kept, _ := st.PushCursors(ctx, "ws"); len(kept) != 2 {
		t.Fatalf("same folder must keep cursors: %v", kept)
	}
	_ = st.SetWorkspaceFolder(ctx, "ws", "/b")
	if gone, _ := st.PushCursors(ctx, "ws"); len(gone) != 0 {
		t.Fatalf("new folder must drop cursors: %v", gone)
	}
}
```

- [ ] **Step 2: correr y ver que falla**

Run: `cd desktop && go test ./internal/localstore/ -run PushCursors`
Expected: FAIL, `st.PushCursors undefined`.

- [ ] **Step 3: implementar**

`sqlite.go`: migración nueva al final de `migrations` (nunca editar las anteriores):

```go
	{
		// shared/entities.md push_cursor: newest reflog entry read per remote ref.
		`create table push_cursor (workspace_id text not null, ref text not null, last_sha text not null, last_at text not null, primary key (workspace_id, ref))`,
	},
```

Métodos (mismo estilo de fechas que el resto del archivo; si usa `time.RFC3339Nano`, igual):

```go
func (s *SQLite) PushCursors(ctx context.Context, workspaceID string) (map[string]PushCursor, error) {
	rows, err := s.db.QueryContext(ctx, `select ref, last_sha, last_at from push_cursor where workspace_id = ?`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]PushCursor{}
	for rows.Next() {
		var ref, sha, at string
		if err := rows.Scan(&ref, &sha, &at); err != nil {
			return nil, err
		}
		t, err := time.Parse(time.RFC3339, at)
		if err != nil {
			return nil, err
		}
		out[ref] = PushCursor{SHA: sha, At: t}
	}
	return out, rows.Err()
}

func (s *SQLite) SavePushCursors(ctx context.Context, workspaceID string, cursors map[string]PushCursor) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for ref, c := range cursors {
		if _, err := tx.ExecContext(ctx, `insert into push_cursor (workspace_id, ref, last_sha, last_at) values (?, ?, ?, ?)
			on conflict (workspace_id, ref) do update set last_sha = excluded.last_sha, last_at = excluded.last_at`,
			workspaceID, ref, c.SHA, c.At.UTC().Format(time.RFC3339)); err != nil {
			return err
		}
	}
	return tx.Commit()
}
```

En `SetWorkspaceFolder`, dentro de la misma transacción o antes del upsert: leer la ruta
actual y, si existe y es distinta de la nueva, `delete from push_cursor where workspace_id = ?`.
Sumar las dos firmas y `PushCursor` a la interfaz `Store` en `store.go`, y a cualquier otra
implementación de `localstore.Store` que exista en tests (`grep -rn "localstore.Store" desktop`).

- [ ] **Step 4: correr**

Run: `cd desktop && go test ./internal/localstore/`
Expected: PASS.

- [ ] **Step 5: docs**

`shared/entities.md`, después de la tabla `device_workspaces` y su párrafo:

```markdown
### `push_cursor`

The newest reflog entry the desktop has read for each remote-tracking ref of a workspace's
linked clone, so each push becomes one `git.push` op (phase 6c).

| Column | Type | Notes |
| --- | --- | --- |
| `workspace_id` | text not null | |
| `ref` | text not null | e.g. `refs/remotes/origin/main` |
| `last_sha` | text not null | sha of that entry |
| `last_at` | text not null | its reflog time, RFC 3339, second precision |

Primary key `(workspace_id, ref)`. Lives in the **local SQLite only**. Linking another folder
to the workspace deletes its rows; with no rows, the next read only records a baseline.
```

`AGENTS.md`, sección Desktop: la línea del SQLite local pasa a
"- Local data lives in `<UserConfigDir>/teamup/teamup.db` (SQLite: snapshot, oplog tail, outbox, push cursors)."

- [ ] **Step 6: commit**

```bash
git add desktop/internal/localstore shared/entities.md AGENTS.md
git commit -m "feat(desktop): cursor de push por ref en el SQLite local (fase 6c)"
```

---

### Task 4: el bridge convierte push en ops `git.push`

**Files:**
- Create: `desktop/internal/bridge/pushes.go`
- Modify: `desktop/internal/bridge/git.go` (`GitSync`, `GitPush`), `desktop/internal/bridge/bridge.go` (struct), `desktop/internal/bridge/terminal.go` (`TerminalOpen`)
- Modify: `desktop/internal/termsvc/termsvc.go` (`OpenOptions.OnExit`)
- Test: `desktop/internal/bridge/pushes_test.go`

**Interfaces:**
- Consumes: `gitsvc.Service.Pushes`, `gitsvc.Cursor`, `gitsvc.Push` (tarea 2);
  `localstore.Store.PushCursors` / `SavePushCursors`, `localstore.PushCursor` (tarea 3);
  `syncsvc.Workspace.Mutate(ctx, []json.RawMessage)`; `b.workspace(id)`; `b.linked(ctx)`.
- Produces: `func (b *Bridge) scanPushes()` (no exportado). Se llama en `GitSync`, después de
  un `GitPush` exitoso y cuando termina una pestaña de terminal.
  `func pushOpID(workspaceID string, p gitsvc.Push) string`.
  `termsvc.OpenOptions.OnExit func()`: se llama, en su propia goroutine, después de emitir
  `terminal:exit` de esa sesión.

- [ ] **Step 1: tests**

Crear `desktop/internal/bridge/pushes_test.go`. Reusa `isolateGit`, `sh`, `signedInBridge`,
`capture` y `fakeserver` de los tests del paquete; `linkedClone` no devuelve el server, así
que este archivo define `linkedCloneWithServer`:

```go
package bridge_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
	"github.com/frannpineroo/teamup/desktop/internal/termsvc"
)

// linkedCloneWithServer is linkedClone plus the fake server, to read the accepted ops.
func linkedCloneWithServer(t *testing.T) (*bridge.Bridge, *fakeserver.Server, string) {
	t.Helper()
	isolateGit(t)
	root := t.TempDir()
	origin := filepath.Join(root, "origin.git")
	sh(t, root, "init", "--bare", "-b", "main", origin)
	mine := filepath.Join(root, "mine")
	sh(t, root, "clone", origin, mine)
	commitAndPush(t, mine, "README.md", "-u", "origin", "main")
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.OpenWorkspace(mine); err != nil {
		t.Fatal(err)
	}
	mine, _ = filepath.EvalSymlinks(mine)
	return b, srv, mine
}

func pushIDs(ids []string) []string {
	var out []string
	for _, id := range ids {
		if strings.HasPrefix(id, "push_") {
			out = append(out, id)
		}
	}
	return out
}

func commitAndPush(t *testing.T, dir, name string, args ...string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(name+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, dir, "add", "-A")
	sh(t, dir, "commit", "-m", name)
	sh(t, dir, append([]string{"push"}, args...)...)
}

func waitPushes(t *testing.T, accepted func() []string, n int) []string {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if got := pushIDs(accepted()); len(got) >= n {
			return got
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("pushes = %v, want %d", pushIDs(accepted()), n)
	return nil
}

func TestPushScanSendsOneOpPerPush(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	if err := b.Resume("ws", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := b.GitSync(); err != nil { // baseline
		t.Fatal(err)
	}
	commitAndPush(t, mine, "a.txt")
	if _, err := b.GitSync(); err != nil {
		t.Fatal(err)
	}
	got := waitPushes(t, srv.AcceptedIDs, 1)
	if len(got) != 1 || len(got[0]) != len("push_")+32 {
		t.Fatalf("ids = %v", got)
	}
}

func TestPushScanIsIdempotent(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	_ = b.Resume("ws", 0)
	_, _ = b.GitSync()
	commitAndPush(t, mine, "a.txt")
	for range 3 {
		_, _ = b.GitSync()
	}
	waitPushes(t, srv.AcceptedIDs, 1)
	time.Sleep(200 * time.Millisecond)
	if got := pushIDs(srv.AcceptedIDs()); len(got) != 1 {
		t.Fatalf("ids = %v (re-reading must not resend)", got)
	}
}

func TestPushScanAfterGitPushAndForceBack(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	_ = b.Resume("ws", 0)
	_, _ = b.GitSync()
	if err := os.WriteFile(filepath.Join(mine, "x.txt"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mine, "add", "-A")
	sh(t, mine, "commit", "-m", "x")
	if err := b.GitPush(); err != nil { // GitPush scans by itself
		t.Fatal(err)
	}
	waitPushes(t, srv.AcceptedIDs, 1)
	head := sh(t, mine, "rev-parse", "HEAD")
	sh(t, mine, "reset", "--hard", "HEAD~1")
	sh(t, mine, "push", "--force")
	time.Sleep(1100 * time.Millisecond) // a new reflog second, so the id differs
	sh(t, mine, "reset", "--hard", head)
	sh(t, mine, "push", "--force")
	_, _ = b.GitSync()
	got := waitPushes(t, srv.AcceptedIDs, 3)
	if len(slices.Compact(slices.Sorted(slices.Values(got)))) != 3 {
		t.Fatalf("ids = %v (pushing back a sha already pushed is a new push)", got)
	}
}

func TestPushScanNeedsALinkedFolder(t *testing.T) {
	b := gitBridge(t)
	if _, err := b.GitSync(); err == nil {
		t.Fatal("GitSync without a folder must fail with not_linked")
	}
}
```

Y en el mismo archivo, la lectura al terminar una pestaña. El bridge la pide con
`OpenOptions.OnExit`, así funciona con cualquier `termsvc.Service`, también el que arman los
tests con su propio shell:

```go
func TestPushScanWhenATerminalEnds(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	tsh := filepath.Join(t.TempDir(), "testsh")
	if err := os.WriteFile(tsh, []byte("#!/bin/sh\nPATH=/usr/bin:/bin; export PATH\nexec /bin/sh -i\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	b.Terminals = termsvc.New(&capture{data: map[string][]byte{}}, termsvc.Options{Shell: tsh})
	t.Cleanup(b.Terminals.CloseAll)
	_ = b.Resume("ws", 0)
	_, _ = b.GitSync() // baseline
	time.Sleep(100 * time.Millisecond)
	info, err := b.TerminalOpen("", 80, 24) // the task 5 adds taskID and taskSeq
	if err != nil {
		t.Fatal(err)
	}
	commitAndPush(t, mine, "t.txt")
	b.TerminalWrite(info.ID, "exit\r")
	waitPushes(t, srv.AcceptedIDs, 1)
}
```

- [ ] **Step 2: correr y ver que falla**

Run: `cd desktop && go test ./internal/bridge/ -run PushScan`
Expected: FAIL (no se envía ningún `push_`).

- [ ] **Step 3: implementar**

Crear `desktop/internal/bridge/pushes.go`:

```go
package bridge

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"strconv"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

// pushOpID is stable for one reflog entry, so reading it twice sends the same op and the
// server drops the repeat. The time is part of it: pushing a sha already pushed is a push.
func pushOpID(workspaceID string, p gitsvc.Push) string {
	sum := sha256.Sum256([]byte(workspaceID + "\x00" + p.Ref + "\x00" + p.HeadSHA + "\x00" + strconv.FormatInt(p.At.Unix(), 10)))
	return "push_" + hex.EncodeToString(sum[:])[:32]
}

// scanPushes turns the pushes made from the linked clone since the last read into git.push
// ops. It never reports to the user: a failure is logged and the next read retries.
func (b *Bridge) scanPushes() {
	if !b.scanMu.TryLock() {
		return
	}
	defer b.scanMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	id := b.activeID()
	f, svc, err := b.linked(ctx)
	if err != nil || f.State != "linked" || id == "" {
		return
	}
	stored, err := b.store.PushCursors(ctx, id)
	if err != nil {
		slog.Warn("push scan: cursors", "err", err)
		return
	}
	since := make(map[string]gitsvc.Cursor, len(stored))
	for ref, c := range stored {
		since[ref] = gitsvc.Cursor{SHA: c.SHA, At: c.At}
	}
	pushes, next, err := svc.Pushes(ctx, since)
	if err != nil {
		slog.Warn("push scan: reflog", "err", err)
		return
	}
	if len(stored) == 0 {
		pushes = nil // first read of this clone: baseline only
	}
	if len(pushes) > 0 {
		w, err := b.workspace(id)
		if err != nil {
			return
		}
		if err := w.Mutate(ctx, b.pushOps(ctx, id, pushes)); err != nil {
			slog.Warn("push scan: enqueue", "err", err)
			return
		}
	}
	save := make(map[string]localstore.PushCursor, len(next))
	for ref, c := range next {
		save[ref] = localstore.PushCursor{SHA: c.SHA, At: c.At}
	}
	if err := b.store.SavePushCursors(ctx, id, save); err != nil {
		slog.Warn("push scan: save cursors", "err", err)
	}
}

func (b *Bridge) pushOps(ctx context.Context, workspaceID string, pushes []gitsvc.Push) []json.RawMessage {
	actor := b.userID(ctx)
	ops := make([]json.RawMessage, 0, len(pushes))
	for _, p := range pushes {
		op, _ := json.Marshal(map[string]any{
			"id": pushOpID(workspaceID, p), "op": "git.push", "entityType": "branch", "entityId": p.Branch,
			"actorId": actor, "actorKind": "user", "at": time.Now().UTC().Format(time.RFC3339Nano),
			"payload": map[string]any{"branch": p.Branch, "headSha": p.HeadSHA, "commits": p.Commits,
				"forced": p.Forced, "newBranch": p.NewBranch},
		})
		ops = append(ops, op)
	}
	return ops
}

// userID is the signed-in user from the cached /me; the server sets the actor anyway.
func (b *Bridge) userID(ctx context.Context) string {
	me, ok, err := b.store.Me(ctx)
	if err != nil || !ok {
		return ""
	}
	var body struct {
		User struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	_ = json.Unmarshal(me, &body)
	return body.User.ID
}
```

(Sacar el import de `syncsvc` de `pushes.go` si no se usa.)

`bridge.go`: sumar `scanMu sync.Mutex` al struct `Bridge`.

`termsvc.go`: `OpenOptions` suma `OnExit func() // called after terminal:exit, on its own goroutine`;
`session` guarda `onExit func()`; en `Open`, `sess := &session{info: ..., proc: p, onExit: o.OnExit}`;
en `pump`, justo después de `s.emit.Emit("terminal:exit", ...)`:

```go
				if sess.onExit != nil {
					go sess.onExit()
				}
```

`bridge/terminal.go`, en `TerminalOpen`, al armar las opciones: `opts.OnExit = b.scanPushes`.

`git.go`:

```go
func (b *Bridge) GitSync() (gitsvc.SyncState, error) {
	st, err := read(b, func(ctx context.Context, s *gitsvc.Service) (gitsvc.SyncState, error) { return s.Sync(ctx) })
	if err == nil {
		go b.scanPushes()
	}
	return st, err
}

func (b *Bridge) GitPush() error {
	err := writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Push(ctx) })
	if err == nil {
		go b.scanPushes()
	}
	return err
}
```

`go b.scanPushes()` + `TryLock` evita trabar `GitSync` y que dos lecturas corran juntas. El
test de idempotencia llama `GitSync` tres veces seguidas: si una lectura se omite por
`TryLock`, la siguiente la cubre; por eso el test espera y vuelve a mirar.

- [ ] **Step 4: correr**

Run: `cd desktop && go test ./internal/bridge/ ./internal/termsvc/`
Expected: PASS, incluido `TestMethodSetMatchesBridgeApi` (no se sumaron métodos exportados).

- [ ] **Step 5: commit**

```bash
git add desktop/internal/bridge
git commit -m "feat(desktop): el bridge envía un op git.push por cada push nuevo de la clone (fase 6c)"
```

---

### Task 5: pestañas de terminal ligadas a una tarea

**Files:**
- Modify: `desktop/internal/termsvc/termsvc.go`, `desktop/internal/bridge/terminal.go`
- Test: `desktop/internal/termsvc/termsvc_test.go`, `desktop/internal/bridge/terminal_test.go`
- Modify: `frontend/src/client/types.ts`, `frontend/src/client/bridgeClient.ts`, `frontend/src/test/fakeClient.ts`, `frontend/src/store/terminal.ts`
- Test: `frontend/src/store/terminal.test.ts`
- Modify: `shared/api.md`

**Interfaces:**
- Produces (Go): `termsvc.Info.TaskID string \`json:"taskId,omitempty"\``,
  `termsvc.OpenOptions.TaskID string`;
  `func (b *Bridge) TerminalOpen(cli, taskID string, taskSeq, cols, rows int) (termsvc.Info, error)`.
- Produces (TS): `TerminalInfo = { id; cli; title; active; taskId?: string }`;
  `TerminalPort.open(cli: string, cols: number, rows: number, task?: { id: string; seq: number }): Promise<TerminalInfo>`;
  `BridgeApi.TerminalOpen(cli: string, taskId: string, taskSeq: number, cols: number, rows: number)`;
  `terminal.openTab(cli: string, cols?: number, rows?: number, task?: { id: string; seq: number })`;
  `terminal.focusTask(taskId: string): boolean` (enfoca la pestaña viva de esa tarea y abre el
  panel; `false` si no hay).

- [ ] **Step 1: tests de Go**

`termsvc_test.go`, siguiendo el patrón de apertura de los tests existentes del archivo:

```go
func TestOpenKeepsTheTask(t *testing.T) {
	s := newService(t) // el helper del archivo que arma un Service con un shell de prueba
	info, err := s.Open(termsvc.OpenOptions{CLI: "claude", Title: "#12 · Claude Code", TaskID: "task-12", Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	if info.TaskID != "task-12" {
		t.Fatalf("info = %+v", info)
	}
	list := s.List()
	if len(list) != 1 || list[0].TaskID != "task-12" || list[0].Title != "#12 · Claude Code" {
		t.Fatalf("list = %+v", list)
	}
}
```

`bridge/terminal_test.go`:

```go
func TestTerminalOpenForATask(t *testing.T) {
	b, _ := terminalBridge(t)
	info, err := b.TerminalOpen("claude", "task-12", 12, 80, 24)
	if err != nil || info.TaskID != "task-12" || info.Title != "#12 · Claude Code" {
		t.Fatalf("claude = %+v, %v", info, err)
	}
	shell, err := b.TerminalOpen("", "task-12", 12, 80, 24)
	if err != nil || shell.Title != "#12" {
		t.Fatalf("shell = %+v, %v", shell, err)
	}
	plain, err := b.TerminalOpen("", "", 0, 80, 24)
	if err != nil || plain.TaskID != "" || plain.Title != "Shell" {
		t.Fatalf("plain = %+v, %v", plain, err)
	}
}
```

Actualizar las llamadas existentes `b.TerminalOpen(cli, cols, rows)` de los tests (incluido
`TestPushScanWhenATerminalEnds` de la tarea 4) a `b.TerminalOpen(cli, "", 0, cols, rows)`.

- [ ] **Step 2: correr y ver que falla**

Run: `cd desktop && go test ./internal/termsvc/ ./internal/bridge/ -run 'Task'`
Expected: FAIL (`unknown field TaskID`).

- [ ] **Step 3: implementar en Go**

`termsvc.go`: sumar `TaskID string \`json:"taskId,omitempty"\`` a `Info` y `TaskID string` a
`OpenOptions`; en `Open`, `Info{ID: id, CLI: o.CLI, Title: o.Title, TaskID: o.TaskID}`.

`bridge/terminal.go`:

```go
// TerminalOpen starts a shell in the active workspace's clone (or ~). With a cli id it
// types that CLI's binary and Enter when it is installed, or only its install command
// when it is not: teamup never runs an install on its own. With a task, the tab belongs to
// it: the frontend shows its owner as working on that task while the tab lives.
func (b *Bridge) TerminalOpen(cli, taskID string, taskSeq, cols, rows int) (termsvc.Info, error) {
	...
	opts := termsvc.OpenOptions{CLI: cli, Title: "Shell", TaskID: taskID, Cols: cols, Rows: rows, OnExit: b.scanPushes}
	if cli != "" {
		... // sin cambios: opts.Title = c.Name, Input
	}
	if taskID != "" {
		if cli == "" {
			opts.Title = fmt.Sprintf("#%d", taskSeq)
		} else {
			opts.Title = fmt.Sprintf("#%d · %s", taskSeq, opts.Title)
		}
	}
	...
}
```

- [ ] **Step 4: tests del frontend**

`frontend/src/store/terminal.test.ts`, con el patrón de mocks que ya usa el archivo:

```ts
it('openTab passes the task and keeps taskId on the tab', async () => {
  const client = currentFakeClient()
  await terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 })
  expect(client.terminal.open).toHaveBeenLastCalledWith('claude', 80, 24, { id: 'task-12', seq: 12 })
  expect(terminal.getState().tabs.at(-1)).toMatchObject({ taskId: 'task-12', exited: null })
})

it('focusTask selects the live tab of that task and opens the panel', async () => {
  await terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 })
  await terminal.openTab('', 80, 24)
  terminal.setMode('collapsed')
  expect(terminal.focusTask('task-12')).toBe(true)
  const s = terminal.getState()
  expect(s.tabs.find((t) => t.id === s.activeId)?.taskId).toBe('task-12')
  expect(s.mode).toBe('open')
  terminal.markExited(s.activeId!, 0)
  expect(terminal.focusTask('task-12')).toBe(false)
  expect(terminal.focusTask('task-99')).toBe(false)
})
```

- [ ] **Step 5: correr y ver que falla**

Run: `cd frontend && npx vitest run src/store/terminal.test.ts`
Expected: FAIL (`focusTask is not a function`).

- [ ] **Step 6: implementar en el frontend**

`client/types.ts`:

```ts
export type TerminalInfo = { id: string; cli: string; title: string; active: boolean; taskId?: string }
export type TerminalTask = { id: string; seq: number }
// in TerminalPort:
  open(cli: string, cols: number, rows: number, task?: TerminalTask): Promise<TerminalInfo>
```

`client/bridgeClient.ts`: `BridgeApi.TerminalOpen(cli: string, taskId: string, taskSeq: number, cols: number, rows: number): Promise<TerminalInfo>`
y `open: (cli, cols, rows, task) => viaBridge(this.api.TerminalOpen(cli, task?.id ?? '', task?.seq ?? 0, cols, rows))`.

`test/fakeClient.ts`: `open: vi.fn(async (cli: string, _cols?: number, _rows?: number, task?: TerminalTask)`
que devuelve `title` con la misma regla del bridge (`#seq · Name`, `#seq` con Shell) y
`taskId: task?.id`.

`store/terminal.ts`:

```ts
  async openTab(cli: string, cols = 80, rows = 24, task?: TerminalTask) {
    try {
      const info = await client.terminal.open(cli, cols, rows, task)
      ...igual que hoy
    } catch (err) { ...igual }
  },

  /** Brings up the live tab of a task, if there is one. */
  focusTask(taskId: string): boolean {
    const tab = [...state.tabs].reverse().find((t) => t.taskId === taskId && t.exited === null)
    if (!tab) return false
    set({ activeId: tab.id, mode: state.mode === 'maximized' ? 'maximized' : 'open' })
    return true
  },
```

`error` guarda también la tarea para que `retry()` reabra la misma pestaña:
`error: { message, cli, task }` y `retry` llama `terminal.openTab(err.cli, 80, 24, err.task)`.

Revisar dónde el frontend restaura pestañas con `list()` (grep `terminal.list`): el `taskId`
viaja en `TerminalInfo` sin más cambios.

- [ ] **Step 7: correr todo**

Run: `cd desktop && go test ./...` y `cd frontend && npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 8: spec**

`shared/api.md`, en el puerto: `open(cli, cols, rows, task?: { id, seq })` y
`TerminalInfo.taskId?`; en la sección de la terminal (cerca de "Output arrives as the Wails
events `terminal:data`"), sumar: "A tab opened with a task carries its `taskId` (also in
`list()`) and is titled `#<seq> · <CLI>` (`#<seq>` for a plain shell). While such a tab is
alive, the desktop publishes presence `working` with that `currentTaskId` and `activity`
`Working on #<seq> with <CLI>`."

- [ ] **Step 9: commit**

```bash
git add desktop frontend shared/api.md
git commit -m "feat: pestañas de terminal ligadas a una tarea (fase 6c)"
```

---

### Task 6: `git.push` en el dominio del frontend

**Files:**
- Modify: `frontend/src/domain/ops.ts`, `frontend/src/domain/apply.ts`
- Test: `frontend/src/domain/apply.test.ts` (crear si no existe; si existe uno con otro nombre para `deriveEvent`, sumar ahí)

**Interfaces:**
- Produces: `OpName` incluye `'git.push'`; `OpPayloads['git.push'] = { branch: string; headSha: string; commits: number; forced?: boolean; newBranch?: boolean }`;
  `ENTITY_BY_OP['git.push'] = 'branch'`; `deriveEvent` devuelve el evento `git.pushed` con los
  mismos textos y regla de `taskId` que el server (tarea 1).

- [ ] **Step 1: tests**

```ts
import { describe, expect, it } from 'vitest'
import { applyOp, deriveEvent } from './apply'
import type { AnyOp } from './ops'
import { entitiesWith } from '../test/builders' // o el helper que arme Entities en los tests existentes

const sha = '0123456789abcdef0123456789abcdef01234567'
const push = (payload: Partial<{ commits: number; forced: boolean; newBranch: boolean }>, branch = 'main'): AnyOp => ({
  id: 'push_1', op: 'git.push', entityType: 'branch', entityId: branch,
  payload: { branch, headSha: sha, commits: 0, ...payload }, actorId: 'user-1', actorKind: 'user', at: '2026-10-01T00:00:00Z',
})

describe('git.push', () => {
  it('narrates like the server', () => {
    const e = entitiesWith({})
    expect(deriveEvent(e, push({ commits: 1 }))?.text).toBe('pushed 1 commit to main')
    expect(deriveEvent(e, push({ commits: 3 }))?.text).toBe('pushed 3 commits to main')
    expect(deriveEvent(e, push({ forced: true }))?.text).toBe('force-pushed to main')
    expect(deriveEvent(e, push({ newBranch: true }))?.text).toBe('published branch main')
    expect(deriveEvent(e, push({ commits: 1 }))).toMatchObject({ id: 'ev_push_1', verb: 'git.pushed', taskId: null, filePath: null })
  })

  it('links the only task on the branch', () => {
    const one = entitiesWith({ tasks: [task('t1', { branch: 'feat/a' }), task('t2', { branch: 'feat/b' }), task('t3', { branch: 'feat/b' })] })
    expect(deriveEvent(one, push({ commits: 1 }, 'feat/a'))?.taskId).toBe('t1')
    expect(deriveEvent(one, push({ commits: 1 }, 'feat/b'))?.taskId).toBeNull()
    expect(deriveEvent(one, push({ commits: 1 }, 'feat/c'))?.taskId).toBeNull()
  })

  it('applyOp adds the event once and changes nothing else', () => {
    const e = entitiesWith({})
    const once = applyOp(e, push({ commits: 1 }))
    expect(once.events[0].id).toBe('ev_push_1')
    expect(once.tasks).toBe(e.tasks)
    expect(applyOp(once, push({ commits: 1 })).events.filter((ev) => ev.id === 'ev_push_1')).toHaveLength(1)
  })
})
```

Si no hay un helper que arme `Entities` desde un snapshot, usar el que usa
`store/workspace.tsx` para el snapshot (`fromSnapshot` en `domain/snapshot.ts`) con
`snapshotDTO({ tasks })` de `test/builders`.

- [ ] **Step 2: correr y ver que falla**

Run: `cd frontend && npx vitest run src/domain/apply.test.ts`
Expected: FAIL (tipo `'git.push'` no existe / `deriveEvent` devuelve `null`).

- [ ] **Step 3: implementar**

`ops.ts`: sumar `| 'git.push'` a `OpName`, el payload a `OpPayloads` y `'git.push': 'branch'`
a `ENTITY_BY_OP`.

`apply.ts`, en `deriveEvent` antes del `default`:

```ts
    case 'git.push': {
      const p = op.payload as Op<'git.push'>['payload']
      const onBranch = Object.values(entities.tasks).filter((t) => t.branch === p.branch)
      const text = p.newBranch
        ? `published branch ${p.branch}`
        : p.forced
          ? `force-pushed to ${p.branch}`
          : `pushed ${p.commits} ${p.commits === 1 ? 'commit' : 'commits'} to ${p.branch}`
      return { ...base, verb: 'git.pushed', text, taskId: onBranch.length === 1 ? onBranch[0].id : null, filePath: null }
    }
```

En `applyOp`, antes del `default`:

```ts
    case 'git.push':
      // A push changes no entity; it only narrates.
      break
```

- [ ] **Step 4: correr**

Run: `cd frontend && npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: commit**

```bash
git add frontend/src/domain
git commit -m "feat(frontend): narración de git.push en Activity (fase 6c)"
```

---

### Task 7: presencia `working` desde las pestañas de tarea

**Files:**
- Modify: `frontend/src/store/terminal.ts` (selector), `frontend/src/store/workspace.tsx`
- Create: `frontend/src/store/working.ts`
- Test: `frontend/src/store/workspace.test.tsx`

**Interfaces:**
- Consumes: `TerminalTab.taskId`, `terminal.openTab(cli, cols, rows, task)`, `terminal.markExited` (tarea 5).
- Produces: `export function liveTaskTabs(s: TerminalState): string` en `terminal.ts`:
  string estable con las pestañas vivas de tareas en orden de apertura, una por línea,
  `taskId + '\t' + title` (string vacío si no hay). Un string y no un array para que
  `useSyncExternalStore` no re-renderice por identidad.
  `export function workingTarget(key: string, tasks: Record<Id, unknown>): { taskId: string; activity: string } | null`
  en `store/working.ts`: la última línea cuya tarea existe.

- [ ] **Step 1: tests**

En `workspace.test.tsx` (mismo `vi.mock('../client', ...)` y `bootWorkspace`):

```ts
describe('working presence', () => {
  it('publishes working while a task tab lives, then falls back', async () => {
    const { client } = await bootWorkspace({ tasks: [task('task-12', { seq: 12 })] })
    const { terminal } = await import('./terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }))
    expect(client.presence.at(-1)).toMatchObject({ state: 'working', currentTaskId: 'task-12', activity: 'Working on #12 with Claude Code' })
    act(() => terminal.markExited(terminal.getState().tabs.at(-1)!.id, 0))
    expect(client.presence.at(-1)).toMatchObject({ state: 'active' })
  })

  it('the newest live task tab wins; a shell tab says no CLI', async () => {
    const { client } = await bootWorkspace({ tasks: [task('task-1', { seq: 1 }), task('task-2', { seq: 2 })] })
    const { terminal } = await import('./terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-1', seq: 1 }))
    await act(() => terminal.openTab('', 80, 24, { id: 'task-2', seq: 2 }))
    expect(client.presence.at(-1)).toMatchObject({ currentTaskId: 'task-2', activity: 'Working on #2' })
    await act(() => terminal.closeTab(terminal.getState().tabs.at(-1)!.id))
    expect(client.presence.at(-1)).toMatchObject({ currentTaskId: 'task-1', activity: 'Working on #1 with Claude Code' })
  })

  it('a tab whose task is gone does not count', async () => {
    const { client } = await bootWorkspace({ tasks: [] })
    const { terminal } = await import('./terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-gone', seq: 9 }))
    expect(client.presence.at(-1)).toMatchObject({ state: 'active' })
  })

  it('plain tabs and terminal output do not change presence', async () => {
    const { client } = await bootWorkspace({ tasks: [task('task-1')] })
    const { terminal } = await import('./terminal')
    const before = client.presence.length
    await act(() => terminal.openTab('claude', 80, 24))
    expect(client.presence.length).toBe(before)
  })
})
```

Si `bootWorkspace` reinicia los módulos (`vi.resetModules`), importar `./terminal` después de
bootear, como arriba, para usar la misma instancia que el provider. Llamar
`resetTerminalStore()` en `afterEach` si los tests comparten el store.

- [ ] **Step 2: correr y ver que falla**

Run: `cd frontend && npx vitest run src/store/workspace.test.tsx -t 'working presence'`
Expected: FAIL (`state: 'active'` en lugar de `working`).

- [ ] **Step 3: implementar**

`terminal.ts`:

```ts
/** Live task tabs in opening order, one "taskId\ttitle" per line. A string, so selecting it
 * re-renders only when the set changes, never on terminal output. */
export function liveTaskTabs(s: TerminalState): string {
  return s.tabs
    .filter((t) => t.taskId && t.exited === null)
    .map((t) => `${t.taskId}\t${t.title}`)
    .join('\n')
}
```

`store/working.ts`:

```ts
import type { Id } from '../domain/types'

/** The task the user is working on: the newest live task tab whose task still exists. */
export function workingTarget(key: string, tasks: Record<Id, unknown>): { taskId: string; activity: string } | null {
  const lines = key ? key.split('\n') : []
  for (let i = lines.length - 1; i >= 0; i--) {
    const [taskId, title] = lines[i].split('\t')
    if (tasks[taskId]) return { taskId, activity: `Working on ${title.replace(' · ', ' with ')}` }
  }
  return null
}
```

`workspace.tsx`, en el provider (importar `useTerminal` y `liveTaskTabs` de `./terminal`, y
`workingTarget` de `./working`):

```ts
  const taskTabs = useTerminal(liveTaskTabs)
  const working = useMemo(() => workingTarget(taskTabs, entities.tasks), [taskTabs, entities.tasks])

  useEffect(() => {
    const workspaceId = workspaceIdRef.current
    if (!workspaceId || !currentUserId) return
    client.publishPresence(workspaceId, working
      ? { state: 'working', activity: working.activity, currentTaskId: working.taskId, filePath: ui.filePath }
      : { state: 'active', activity: activityLabel(ui.focus), currentTaskId: ui.taskId, filePath: ui.filePath })
  }, [ui.focus, ui.taskId, ui.filePath, currentUserId, working?.taskId, working?.activity])
```

(`entities.tasks` cambia de identidad con cada op de
tareas: el `useMemo` recalcula pero el efecto solo corre si cambian `taskId` o `activity`.)

- [ ] **Step 4: correr**

Run: `cd frontend && npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: commit**

```bash
git add frontend/src/store
git commit -m "feat(frontend): presencia working mientras vive una pestaña de tarea (fase 6c)"
```

---

### Task 8: botón Work on this, fila "working on this" y punto `working`

**Files:**
- Modify: `frontend/src/views/TaskDetail.tsx`, `frontend/src/store/selectors.ts` (`seq` en el `Task` de vista), `frontend/src/types.ts`
- Modify: `frontend/src/components/ui.tsx` (`Presence`), `frontend/src/index.css`
- Test: `frontend/src/views/TaskDetail.test.tsx` (crear)

**Interfaces:**
- Consumes: `CliMenu({ onPick, onClose })`, `terminal.openTab(cli, 80, 24, { id, seq })`,
  `terminal.focusTask(taskId)` (tarea 5); `client.terminal.supported()`; `index.membersById`,
  `Member.state`, `Member.activity`, `Member.currentTaskId`.
- Produces: `Task.seq: number` en `types.ts` (vista), llenado en `buildTask`;
  `Presence` pinta `working` con la clase `dot working`.

- [ ] **Step 1: tests**

Crear `frontend/src/views/TaskDetail.test.tsx`:

```tsx
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { task, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function openDetail(overrides = {}) {
  const booted = await bootWorkspace({ tasks: [task('task-12', { seq: 12, title: 'Login' })], ...overrides }, async () => {
    const { Tasks } = await import('./Tasks')
    return <Tasks />
  })
  await act(() => booted.store.dispatch({ type: 'open-task', id: 'task-12' }))
  return booted
}

describe('TaskDetail working', () => {
  afterEach(async () => {
    const { resetTerminalStore } = await import('../store/terminal')
    resetTerminalStore()
  })

  it('Work on this opens a tab for the task with the picked CLI', async () => {
    const { client } = await openDetail()
    fireEvent.click(await screen.findByRole('button', { name: 'Work on this' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Claude Code' }))
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenLastCalledWith('claude', 80, 24, { id: 'task-12', seq: 12 }))
  })

  it('with a live tab it focuses it instead of opening another', async () => {
    const { client } = await openDetail()
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }))
    terminal.setMode('collapsed')
    client.terminal.open.mockClear()
    fireEvent.click(await screen.findByRole('button', { name: 'Work on this' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(client.terminal.open).not.toHaveBeenCalled()
    expect(terminal.getState().mode).toBe('open')
  })

  it('is hidden when the terminal is not supported', async () => {
    const { freshClient } = await import('../test/boot')
    const client = await freshClient()
    client.terminal.supported.mockResolvedValue(false)
    await bootWorkspace({ tasks: [task('task-12', { seq: 12 })] }, async () => {
      const { Tasks } = await import('./Tasks')
      return <Tasks />
    }, { client }).then(({ store }) => act(() => store.dispatch({ type: 'open-task', id: 'task-12' })))
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Work on this' })).toBeNull()
  })

  it('lists who is working on this task', async () => {
    const { client } = await openDetail({ users: [user('user-1', 'Fran'), user('user-2', 'Ana'), user('user-3', 'Leo')] })
    act(() => client.handlers?.onPresence([
      { workspaceId: 'ws-1', actorId: 'user-2', actorKind: 'user', state: 'working', activity: 'Working on #12 with Claude Code', currentTaskId: 'task-12', updatedAt: '', expiresAt: '' },
      { workspaceId: 'ws-1', actorId: 'user-3', actorKind: 'user', state: 'working', activity: 'Working on #12', currentTaskId: 'task-12', updatedAt: '', expiresAt: '' },
    ]))
    expect(await screen.findByText(/Ana is working on this with Claude Code/)).toBeTruthy()
    expect(screen.getByText(/Leo is working on this$/)).toBeTruthy()
  })

  it('hides the row when nobody works on it', async () => {
    await openDetail()
    expect(screen.queryByText(/is working on this/)).toBeNull()
  })
})
```

Ajustar la forma exacta de `Presence` en `onPresence` al tipo de `domain/types.ts`
(`progress`, `filePath` opcionales) y los nombres de `users` a como los use `snapshotDTO`
para que `displayName` devuelva "Ana" y "Leo".

- [ ] **Step 2: correr y ver que falla**

Run: `cd frontend && npx vitest run src/views/TaskDetail.test.tsx`
Expected: FAIL (no hay botón "Work on this").

- [ ] **Step 3: implementar**

`types.ts`: `seq: number` en `Task`. `selectors.ts`, en `buildTask`: `seq: task.seq,`.

`TaskDetail.tsx`: dentro de `.pills`, después del input de rama:

```tsx
            <WorkOnThis task={task} />
```

y antes de la sección "What’s going on":

```tsx
      <WorkingOnThis taskId={task.id} />
```

Componentes en el mismo archivo:

```tsx
function WorkOnThis({ task }: { task: Task }) {
  const [supported, setSupported] = useState(false)
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    let live = true
    void client.terminal.supported().then((ok) => live && setSupported(ok), () => {})
    return () => {
      live = false
    }
  }, [])
  if (!supported) return null
  return (
    <span className="work-on-this">
      <button
        className="pill"
        type="button"
        onClick={() => {
          if (!terminal.focusTask(task.id)) setMenu(true)
        }}
      >
        Work on this
      </button>
      {menu && (
        <CliMenu
          onPick={(cli) => {
            setMenu(false)
            void terminal.openTab(cli, 80, 24, { id: task.id, seq: task.seq })
          }}
          onClose={() => setMenu(false)}
        />
      )}
    </span>
  )
}

function WorkingOnThis({ taskId }: { taskId: string }) {
  const { workspace } = useWorkspace()
  const working = workspace.members.filter((m) => m.state === 'working' && m.currentTaskId === taskId)
  if (working.length === 0) return null
  return (
    <section className="block working-on-this">
      {working.map((m) => {
        const cli = m.activity.split(' with ')[1]
        return (
          <div key={m.id} className="working-row">
            <Avatar member={m} />
            <span>
              {displayName(m)} is working on this{cli ? ` with ${cli}` : ''}
            </span>
          </div>
        )
      })}
    </section>
  )
}
```

Imports: `useEffect, useState` de React, `client` de `../client`, `terminal` de
`../store/terminal`, `CliMenu` de `../components/CliMenu`, `Avatar` de `../components/ui`,
`displayName` de `../lib/names`. Si el menú necesita cerrarse al hacer clic afuera, usar lo
mismo que hace `TerminalPanel` con su `CliMenu`.

`ui.tsx`, en `Presence`:

```tsx
  const cls =
    member.kind === 'agent' ? 'dot agent' : member.state === 'working' ? 'dot live working' : live ? 'dot live' : away ? 'dot away' : 'dot'
```

`index.css`: junto a `.dot.live`, una regla `.dot.working` con un color de acento propio
(reusar una variable de color existente, por ejemplo la de "in progress" si la hay), y estilos
mínimos para `.work-on-this` (posición relativa para el menú, como en el panel de terminal) y
`.working-row` (avatar y texto en fila con `gap`). Sin rediseñar nada más.

- [ ] **Step 4: correr**

Run: `cd frontend && npx vitest run && npx tsc --noEmit`
Expected: PASS (incluidos `Team.test.tsx`, `contrast.test.ts` y `layout.test.tsx`).

- [ ] **Step 5: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): Work on this en la tarea y quién trabaja en ella (fase 6c)"
```

---

### Task 9: docs y prueba en la app real

**Files:**
- Modify: `docs/ROADMAP.md`, `docs/PENDIENTES.md`

- [ ] **Step 1: roadmap**

`docs/ROADMAP.md`:
- Fila 6c: `| 6c | Presencia "trabajando en #N con <CLI>" y push en Activity | ✅ Hecha | \`fase-6c-presencia\`, ver \`docs/superpowers/specs/2026-10-01-presencia-de-trabajo-design.md\` |`
- En la sección de la fase 6, el punto **6c** pasa a "✅ Hecha. **Work on this** en la tarea abre una pestaña de terminal ligada a ella y la presencia dice "Working on #12 with Claude Code" en Team, el Overview y la tarea. Cada push hecho desde la clone (botón, terminal embebida o externa) se lee del reflog y aparece una vez en Activity, ligado a la tarea de la rama."
- Fase 11: sumar "El botón **Work on this** ya existe (6c): falta crear la rama y pasarle el contexto a la CLI."

- [ ] **Step 2: pendientes**

`docs/PENDIENTES.md`, en la lista de pendientes de vistas: "Indicador de quién trabaja en cada tarjeta del board y de la lista de tareas (6c lo muestra solo en Team, Overview y el detalle)."

- [ ] **Step 3: verificación completa**

```bash
cd server && go test ./...
set -a; source ../.env; set +a; TEAMUP_TEST_DB_URL=${TEAMUP_TEST_DB_URL:-$TEAMUP_DB_URL} go test ./internal/store/...
cd ../desktop && go test ./...
cd ../frontend && npx vitest run && npx tsc --noEmit && npm run lint --if-present
```

Expected: todo PASS.

- [ ] **Step 4: app real**

Reiniciar el server (cambió código del server; liberar el puerto con
`lsof -ti tcp:8787 -sTCP:LISTEN`), recompilar el frontend (`desktop/scripts/build-frontend.sh`) y
relanzar el desktop en background con timeout de 2 h. Verificar:
- **Work on this** en una tarea con rama: elegir Claude Code, se abre `#N · Claude Code` en la carpeta del repo; Team y el Overview muestran "Working on #N with Claude Code"; la tarea muestra la fila.
- Cerrar la pestaña: la presencia vuelve a "Looking at…".
- Commit y push desde la terminal embebida en la rama de la tarea, volver el foco a la app: aparece "pushed 1 commit to <rama>" en Activity, en el Overview y en la actividad de la tarea, una sola vez.
- Push desde Project (botón Push): aparece una vez.

- [ ] **Step 5: commit**

```bash
git add docs
git commit -m "docs: roadmap y pendientes con la 6c hecha"
```

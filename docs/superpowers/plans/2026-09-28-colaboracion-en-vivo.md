# Colaboración en vivo (fase 5): plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usar superpowers:executing-plans (o
> superpowers:subagent-driven-development) para implementar este plan tarea por tarea. Los
> pasos usan checkboxes (`- [ ]`) para el seguimiento.

**Objetivo:** canal General, grupos privados, no leídos, menciones e indicador de escritura
dentro de Team en el desktop, sobre el protocolo que ya existe.

**Arquitectura:** sin tablas nuevas. General es un hilo `kind: project` que crea el server
(seed + migración). Grupos y 1:1 son hilos `kind: chat` privados; el título distingue un
grupo. El server endurece las reglas de participantes. El frontend deriva canales, no
leídos y menciones de `entities`; typing vive en un store externo chico, como los drafts.
El desktop refresca el snapshot cuando llega un `thread.participant.add`, para que quien
entra a un grupo reciba el hilo y su historial.

**Stack:** Go (server `internal/ops`, `seed`, migraciones goose; desktop `syncsvc`), React
19 + TypeScript + vitest (frontend).

**Spec:** [`docs/superpowers/specs/2026-09-28-colaboracion-en-vivo-design.md`](../specs/2026-09-28-colaboracion-en-vivo-design.md)

## Restricciones globales

- Rama `fase-5-colaboracion`. Una tarea, un commit. Commits en español (conventional
  commits) con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Docs en `docs/` en español. `shared/api.md` y `shared/entities.md` se editan en inglés.
  Comentarios e identificadores de código en inglés. Copy de UI en inglés, como el resto de
  la app (`Send`, `New group`, `Members`).
- Nada de datos inventados. Tests con ids genéricos (`user-1`, `user-2`, `thread-1`).
- Agentes: nunca en canales, grupos, menciones ni en la lista de miembros de un grupo. La
  UI de agentes existente no se toca.
- Id de General: `thread-general-<workspaceId>`.
- Formato de mención: `@[Nombre](user-id)`.
- Typing: emitir como mucho una vez cada 3000 ms por hilo; expirar a los 5000 ms.
- Al terminar cada tarea: tests en verde, reconstruir el frontend y relanzar el desktop
  (`desktop/scripts/build-frontend.sh`, luego `go run ./cmd/teamup` desde `desktop/`),
  reiniciar el server si cambió código del server, y frenar para que el usuario revise.
  Nunca matar procesos con `lsof -ti tcp:8787 | xargs kill`; usar `-sTCP:LISTEN`.

## Foco de revisión

1. **Te suman a un grupo que ya existía:** el grupo aparece con su historial sin reiniciar
   la app. Test en la tarea 4 (`syncsvc`).
2. **Grupo de dos personas con título:** no se mezcla con el 1:1 de esas dos personas.
   Test en la tarea 4 (`directThreadId` y Team).
3. **Renombrar un grupo a vacío o espacios:** el server lo rechaza y la UI no lo manda.
   Tests en la tarea 1 y en la tarea 4.
4. **Mensajes propios y lecturas repetidas:** un mensaje propio nunca cuenta como no leído
   y `thread.read` no se manda si no avanza. Tests en la tarea 5.
5. **Mención rota o a alguien que ya no está:** se ve como texto o como el nombre guardado
   sin resaltar, sin romper el mensaje. Tests en la tarea 6.

---

## Mapa de archivos

Server:
- Modificar `server/internal/ops/thread.go`: reglas de participantes y título.
- Crear `server/internal/ops/thread_test.go`: tests de esas reglas.
- Modificar `server/internal/domain/entities.go`: `GeneralThreadID`.
- Modificar `server/internal/seed/seed.go`: crea General.
- Crear `server/migrations/00006_general_channel.sql`: backfill de General.
- Modificar `server/internal/store/storetest/storetest.go` y
  `server/internal/store/pgstore/pgstore_test.go`: tests de seed y migración.
- Modificar `shared/api.md` y `shared/entities.md` (en inglés).

Desktop:
- Modificar `desktop/internal/syncsvc/loop.go`: refrescar snapshot ante
  `thread.participant.add`.
- Modificar `desktop/internal/syncsvc/live_test.go`: test de eso.

Frontend:
- `src/types.ts`: `Channel`, `Unread`, `Focus` de canal, prompt `new-group`,
  `ChatSession.isGroup`.
- `src/store/selectors.ts`: `buildChannels`, `generalThreadId`, `buildUnread`; `buildChat`
  y `directThreadId` distinguen grupos.
- `src/store/workspace.tsx`: `channelId`, `openChannel`, `channels`, `unread`, acciones de
  mensajes, grupos, lecturas y typing.
- Crear `src/store/typing.ts`: store externo de "escribiendo".
- Crear `src/lib/mentions.ts`: parseo y armado de tokens.
- Crear `src/views/Conversation.tsx`: lista de mensajes, composer, menciones, typing y
  auto-scroll, compartido por 1:1 y canales. Sale de `Team.tsx` (`DirectMessage`,
  `DirectComposer`).
- Crear `src/views/Channels.tsx`: sección Canales de la lista y panel de canal.
- Crear `src/components/GroupDialogs.tsx`: Nuevo grupo y Miembros.
- Modificar `src/views/Team.tsx`, `src/App.tsx`, `src/components/Sidebar.tsx`,
  `src/components/Palette.tsx`, `src/components/Overlays.tsx`, `src/index.css`.
- Modificar `src/test/fakeClient.ts`: registrar llamadas a `typing`.
- Tests nuevos al lado de cada archivo.

---

### Tarea 1: Reglas de participantes en el server

**Archivos:**
- Modificar: `server/internal/ops/thread.go`
- Crear: `server/internal/ops/thread_test.go`
- Modificar: `shared/api.md` (sección de validación de ops, después del párrafo "Server-side
  validation for every op")
- Modificar: `docs/superpowers/specs/2026-09-28-colaboracion-en-vivo-design.md` (la regla 1
  también vale para `participantIds` de `thread.create`)

**Interfaces:**
- Consume: `tx.WorkspaceRole(ctx, userID) (domain.OrgRole, bool, error)`,
  `tx.GetThreadParticipant`, `requireThread`.
- Produce: errores `ops.ErrInvalid` / `ops.ErrForbidden` para las reglas; nada que otras
  tareas llamen.

- [ ] **Paso 1: escribir los tests que fallan**

`server/internal/ops/thread_test.go`:

```go
package ops_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

// addMember creates a user and makes them a member of the fixture org and workspace.
func addMember(t *testing.T, st store.Store, id string) {
	t.Helper()
	ctx := context.Background()
	now := time.Now()
	if err := st.CreateUser(ctx, &domain.User{ID: id, Email: id + "@teamup.dev", Name: id, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: testfixture.OrgID, UserID: id, Role: domain.RoleMember, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: id, Role: domain.RoleMember, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
}

func op(id string, name domain.OpName, entity, payload string) domain.Op {
	return domain.Op{ID: id, Op: name, EntityID: entity, Payload: json.RawMessage(payload)}
}

func applyAs(st store.Store, actor string, batch ...domain.Op) error {
	_, _, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, actor, domain.ActorUser, "web", batch)
	return err
}

// group creates "group-1" owned by the default user with user-2 in it.
func group(t *testing.T) store.Store {
	t.Helper()
	st := seeded(t)
	addMember(t, st, "user-2")
	addMember(t, st, "user-3")
	if err := applyAs(st, testfixture.DefaultUserID, op("op-g", domain.OpThreadCreate, "group-1",
		`{"kind":"chat","title":"Design","visibility":"private","participantIds":["user-2"]}`)); err != nil {
		t.Fatal(err)
	}
	return st
}

func TestParticipantAddRequiresWorkspaceMember(t *testing.T) {
	st := group(t)
	err := applyAs(st, testfixture.DefaultUserID, op("op-a", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"stranger"}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("adding a non-member: err = %v", err)
	}
	err = applyAs(st, testfixture.DefaultUserID, op("op-b", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"user-3","actorKind":"agent"}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("adding as agent: err = %v", err)
	}
	if err := applyAs(st, "user-2", op("op-c", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"user-3"}`)); err != nil {
		t.Fatalf("any participant adds a workspace member: %v", err)
	}
}

func TestThreadCreateParticipantsMustBeMembers(t *testing.T) {
	st := seeded(t)
	err := applyAs(st, testfixture.DefaultUserID, op("op-g", domain.OpThreadCreate, "group-x",
		`{"kind":"chat","title":"X","visibility":"private","participantIds":["stranger"]}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("creating with a non-member: err = %v", err)
	}
}

func TestParticipantRemoveOnlyOwnerRemovesOthers(t *testing.T) {
	st := group(t)
	if err := applyAs(st, testfixture.DefaultUserID, op("op-add", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"user-3"}`)); err != nil {
		t.Fatal(err)
	}
	err := applyAs(st, "user-2", op("op-r1", domain.OpThreadParticipantRemove, "group-1", `{"actorId":"user-3"}`))
	if !errors.Is(err, ops.ErrForbidden) {
		t.Fatalf("watcher removing someone else: err = %v", err)
	}
	if err := applyAs(st, "user-2", op("op-r2", domain.OpThreadParticipantRemove, "group-1", `{"actorId":"user-2"}`)); err != nil {
		t.Fatalf("leaving: %v", err)
	}
	if err := applyAs(st, testfixture.DefaultUserID, op("op-r3", domain.OpThreadParticipantRemove, "group-1", `{"actorId":"user-3"}`)); err != nil {
		t.Fatalf("owner removing: %v", err)
	}
}

func TestParticipantOpsRefusedOnGeneralAndDirect(t *testing.T) {
	st := seeded(t)
	addMember(t, st, "user-2")
	addMember(t, st, "user-3")
	if err := applyAs(st, testfixture.DefaultUserID,
		op("op-p", domain.OpThreadCreate, "project-1", `{"kind":"project","title":"General","visibility":"team"}`),
		op("op-d", domain.OpThreadCreate, "direct-1", `{"kind":"chat","visibility":"private","participantIds":["user-2"]}`),
	); err != nil {
		t.Fatal(err)
	}
	for _, thread := range []string{"project-1", "direct-1"} {
		err := applyAs(st, testfixture.DefaultUserID, op("op-add-"+thread, domain.OpThreadParticipantAdd, thread, `{"actorId":"user-3"}`))
		if !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("add on %s: err = %v", thread, err)
		}
		err = applyAs(st, testfixture.DefaultUserID, op("op-rm-"+thread, domain.OpThreadParticipantRemove, thread, `{"actorId":"`+testfixture.DefaultUserID+`"}`))
		if !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("remove on %s: err = %v", thread, err)
		}
	}
}

func TestThreadUpdateTitleRules(t *testing.T) {
	st := group(t)
	if err := applyAs(st, testfixture.DefaultUserID,
		op("op-d", domain.OpThreadCreate, "direct-1", `{"kind":"chat","visibility":"private","participantIds":["user-2"]}`)); err != nil {
		t.Fatal(err)
	}
	err := applyAs(st, testfixture.DefaultUserID, op("op-t1", domain.OpThreadUpdate, "direct-1", `{"title":"Now a group"}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("titling a direct chat: err = %v", err)
	}
	err = applyAs(st, "user-2", op("op-t2", domain.OpThreadUpdate, "group-1", `{"title":"   "}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("blank group title: err = %v", err)
	}
	if err := applyAs(st, "user-2", op("op-t3", domain.OpThreadUpdate, "group-1", `{"title":"Design team"}`)); err != nil {
		t.Fatalf("any participant renames: %v", err)
	}
}
```

- [ ] **Paso 2: correr y ver que fallan**

Run: `cd server && go test ./internal/ops -run 'Participant|ThreadCreateParticipants|ThreadUpdateTitle' -v`
Esperado: FAIL en todos (hoy no se valida nada de esto).

- [ ] **Paso 3: implementar**

En `server/internal/ops/thread.go`, agregar `"strings"` a los imports y estas funciones:

```go
// isDirect reports whether th is a one-to-one chat: a chat thread without a title.
func isDirect(th *domain.Thread) bool {
	return th.Kind == domain.ThreadChat && (th.Title == nil || strings.TrimSpace(*th.Title) == "")
}

// requireGroup is requireThread for participant ops: General (kind project) has no member
// list and a one-to-one chat never becomes a group.
func requireGroup(ctx context.Context, tx store.Tx, threadID, userID string) (*domain.Thread, error) {
	th, err := requireThread(ctx, tx, threadID, userID)
	if err != nil {
		return nil, err
	}
	if th.Kind == domain.ThreadProject || isDirect(th) {
		return nil, fmt.Errorf("%w: this conversation has no member list", ErrInvalid)
	}
	return th, nil
}

// requireWorkspaceUser refuses anyone who is not a member of the op's workspace.
func requireWorkspaceUser(ctx context.Context, tx store.Tx, userID string) error {
	_, member, err := tx.WorkspaceRole(ctx, userID)
	if err != nil {
		return err
	}
	if !member {
		return fmt.Errorf("%w: %s is not a member of this workspace", ErrInvalid, userID)
	}
	return nil
}
```

En `applyThreadCreate`, dentro del `for _, id := range p.ParticipantIDs`, después del
`continue` del propio actor:

```go
		if err := requireWorkspaceUser(ctx, tx, id); err != nil {
			return err
		}
```

En `applyThreadUpdate`, reemplazar el bloque `if p.Title != nil { th.Title = p.Title }` por:

```go
	if p.Title != nil {
		if isDirect(th) {
			return fmt.Errorf("%w: a one-to-one chat has no title", ErrInvalid)
		}
		if th.Kind == domain.ThreadChat && strings.TrimSpace(*p.Title) == "" {
			return fmt.Errorf("%w: a group needs a name", ErrInvalid)
		}
		title := strings.TrimSpace(*p.Title)
		th.Title = &title
	}
```

`applyThreadParticipantAdd` queda:

```go
func applyThreadParticipantAdd(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if _, err := requireGroup(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	var p threadParticipantPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.ActorID == "" {
		return fmt.Errorf("%w: actorId is required", ErrInvalid)
	}
	if p.ActorKind != "" && p.ActorKind != domain.ActorUser {
		return fmt.Errorf("%w: only people join a conversation", ErrInvalid)
	}
	if err := requireWorkspaceUser(ctx, tx, p.ActorID); err != nil {
		return err
	}
	role := domain.ThreadRoleWatcher
	if p.Role != nil {
		if !p.Role.Valid() {
			return fmt.Errorf("%w: invalid role", ErrInvalid)
		}
		role = *p.Role
	}
	return tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{
		ThreadID: op.EntityID, ActorID: p.ActorID, ActorKind: domain.ActorUser, Role: role, CreatedAt: now,
	})
}
```

`applyThreadParticipantRemove` queda:

```go
func applyThreadParticipantRemove(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if _, err := requireGroup(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	var p threadParticipantRemovePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.ActorID != op.ActorID {
		self, err := tx.GetThreadParticipant(ctx, op.EntityID, op.ActorID)
		if err != nil && !notFound(err) {
			return err
		}
		if self == nil || self.Role != domain.ThreadRoleOwner {
			return fmt.Errorf("%w: only the group owner removes other people", ErrForbidden)
		}
	}
	return tx.DeleteThreadParticipant(ctx, op.EntityID, p.ActorID)
}
```

- [ ] **Paso 4: correr y ver que pasan**

Run: `cd server && go test ./internal/ops -v -run 'Participant|ThreadCreateParticipants|ThreadUpdateTitle'`
Esperado: PASS. Después `go test ./...` completo (con `TEAMUP_TEST_DB_URL`): PASS.

- [ ] **Paso 5: spec**

En `shared/api.md`, después del párrafo "Server-side validation for every op…", agregar:

```markdown
Thread membership rules (fase 5):

- `thread.create` `participantIds` and `thread.participant.add` `actorId` must be members
  of the workspace, and only people (`actorKind: user`) join a conversation; otherwise
  `invalid`.
- `thread.participant.add` / `.remove` on a `project` thread or on a one-to-one chat (a
  `chat` thread without a title) are `invalid`: the workspace channel has no member list
  and a one-to-one chat never becomes a group.
- `thread.participant.remove` of someone else requires the actor to have role `owner` in
  that thread (`forbidden` otherwise). Removing yourself (leaving) is always allowed.
- `thread.update` cannot give a title to a one-to-one chat, and a group's title cannot be
  blank: both `invalid`. Titles are trimmed.
```

En el spec de la fase, en "Cambios de reglas en el server", regla 1, agregar al final:
"Vale también para los `participantIds` de `thread.create`."

- [ ] **Paso 6: commit**

```bash
git add server/internal/ops shared/api.md docs/superpowers/specs/2026-09-28-colaboracion-en-vivo-design.md
git commit -m "feat(server): reglas de participantes y títulos de grupos (fase 5)"
```

Reiniciar el server, relanzar el desktop y frenar para revisión.

---

### Tarea 2: Canal General

**Archivos:**
- Modificar: `server/internal/domain/entities.go`
- Modificar: `server/internal/seed/seed.go`
- Crear: `server/migrations/00006_general_channel.sql`
- Modificar: `server/internal/store/storetest/storetest.go` (`testSeed`)
- Modificar: `server/internal/store/pgstore/pgstore_test.go`
- Modificar: `shared/entities.md` (sección `threads`)

**Interfaces:**
- Produce: `domain.GeneralThreadID(workspaceID string) string` y
  `seed.GeneralTitle = "General"`. El frontend replica el id en la tarea 3.

- [ ] **Paso 1: tests que fallan**

En `storetest.go`, `testSeed`: el chequeo de "seed invented content" cambia `len(snap.Threads) != 0`
por `len(snap.Threads) != 1`, y agregar al final:

```go
	general := snap.Threads[0]
	if general.ID != domain.GeneralThreadID(seed.WorkspaceID) || general.Kind != domain.ThreadProject ||
		general.Visibility != domain.VisibilityTeam || general.Title == nil || *general.Title != seed.GeneralTitle ||
		general.CreatedBy != "seed-owner" {
		t.Fatalf("general channel = %+v", general)
	}
	memberSnap, err := s.Snapshot(ctx, seed.WorkspaceID, "seed-member")
	must(t, err)
	if len(memberSnap.Threads) != 1 || memberSnap.Threads[0].ID != general.ID {
		t.Fatalf("a member does not see General: %+v", memberSnap.Threads)
	}
```

(El `seed.Run` se llama dos veces al principio del test: eso ya prueba la idempotencia,
porque sigue habiendo un solo hilo.)

En `pgstore_test.go`, agregar:

```go
func TestMigrationBackfillsGeneral(t *testing.T) {
	base := testDatabaseURL(t)
	ctx := context.Background()
	db, err := sql.Open("pgx", freshSchema(t, base))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	p, err := migrations.NewProvider(db)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(ctx, 5); err != nil {
		t.Fatalf("up to 5: %v", err)
	}
	for _, q := range []string{
		`insert into users (id, email, name, initials) values ('u-owner', 'o@example.test', 'Owner', 'OW'), ('u-member', 'm@example.test', 'Member', 'ME')`,
		`insert into organizations (id, name, slug) values ('org-a', 'A', 'a')`,
		`insert into workspaces (id, org_id, name) values ('ws-a', 'org-a', 'A'), ('ws-empty', 'org-a', 'Empty')`,
		`insert into workspace_memberships (workspace_id, user_id, role) values ('ws-a', 'u-member', 'member'), ('ws-a', 'u-owner', 'owner')`,
	} {
		if _, err := db.ExecContext(ctx, q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up: %v", err)
	}
	var id, kind, title, visibility, createdBy string
	err = db.QueryRowContext(ctx, `select id, kind, title, visibility, created_by from threads where workspace_id = 'ws-a'`).
		Scan(&id, &kind, &title, &visibility, &createdBy)
	if err != nil {
		t.Fatal(err)
	}
	if id != "thread-general-ws-a" || kind != "project" || title != "General" || visibility != "team" || createdBy != "u-owner" {
		t.Fatalf("general = %s %s %s %s %s", id, kind, title, visibility, createdBy)
	}
	var n int
	if err := db.QueryRowContext(ctx, `select count(*) from threads where workspace_id = 'ws-empty'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("a workspace without an owner got %d threads", n)
	}
}
```

- [ ] **Paso 2: correr y ver que fallan**

Run: `cd server && set -a && source ../.env && set +a && go test ./internal/store/... -run 'Seed|Contract|BackfillsGeneral' -v`
Esperado: FAIL (`GeneralThreadID` no existe; no compila).

- [ ] **Paso 3: implementar**

`server/internal/domain/entities.go`, junto al tipo `Thread`:

```go
// GeneralThreadID is the id of a workspace's General channel: its one project thread.
// The server creates it (seed and migration 00006); clients never do.
func GeneralThreadID(workspaceID string) string { return "thread-general-" + workspaceID }
```

`server/internal/seed/seed.go`: agregar `GeneralTitle = "General"` al bloque `const`,
actualizar el comentario del paquete ("It never invents content (tasks, messages,
agents): the only thread it creates is the workspace's General channel, which is
structure, not content.") y, al final de `Run`, antes del `return nil`:

```go
	return ensureGeneral(ctx, s, ownerID, now)
}

// ensureGeneral creates the workspace's General channel unless it exists already.
func ensureGeneral(ctx context.Context, s store.Store, ownerID string, now time.Time) error {
	id := domain.GeneralThreadID(WorkspaceID)
	return s.Apply(ctx, WorkspaceID, func(ctx context.Context, tx store.Tx) error {
		if _, err := tx.GetThread(ctx, id); err == nil {
			return nil
		} else if !errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("seed: check general: %w", err)
		}
		title := GeneralTitle
		return tx.PutThread(ctx, &domain.Thread{
			ID: id, WorkspaceID: WorkspaceID, Kind: domain.ThreadProject, Title: &title,
			Visibility: domain.VisibilityTeam, CreatedBy: ownerID, CreatedAt: now, UpdatedAt: now,
		})
	})
```

(El `return nil` final de `Run` desaparece: lo reemplaza `return ensureGeneral(...)`.
Revisar los nombres exactos de los campos de `domain.Thread` en `entities.go` antes de
compilar.)

`server/migrations/00006_general_channel.sql`:

```sql
-- The General channel: one project thread per workspace, visible to the whole team.
-- New workspaces get it from the seed; this backfills the ones that already exist.
-- See shared/entities.md (threads).

-- +goose Up
insert into threads (id, workspace_id, kind, subject_id, title, visibility, created_by)
select 'thread-general-' || w.id, w.id, 'project', null, 'General', 'team', owner.user_id
from workspaces w
join lateral (
  select m.user_id
  from workspace_memberships m
  where m.workspace_id = w.id and m.role = 'owner'
  order by m.created_at, m.user_id
  limit 1
) owner on true
on conflict do nothing;

-- +goose Down
-- Deletes the General channels and, by cascade, their messages.
delete from threads where kind = 'project' and id = 'thread-general-' || workspace_id;
```

- [ ] **Paso 4: correr y ver que pasan**

Run: `cd server && set -a && source ../.env && set +a && go test ./...`
Esperado: PASS. Si algún test de `ops` o `api` contaba hilos del fixture, ajustarlo: el
fixture ahora trae General.

- [ ] **Paso 5: spec**

`shared/entities.md`, al final de la sección `### threads`:

```markdown
Every workspace has exactly one `project` thread, its General channel: id
`thread-general-<workspaceId>`, title `General`, visibility `team`, `created_by` the
workspace owner. The server creates it (the seed for new workspaces, migration 00006 for
existing ones); clients never create it. Being a workspace member is being in General: it
has no participants to manage.

A `chat` thread with a title is a group; without a title it is a one-to-one chat between
exactly two people.
```

- [ ] **Paso 6: commit**

```bash
git add server shared/entities.md
git commit -m "feat(server): canal General por workspace, desde el seed y una migración (fase 5)"
```

Reiniciar el server (aplica la migración), relanzar el desktop y frenar para revisión.

---

### Tarea 3: Canales en Team

**Archivos:**
- Modificar: `frontend/src/types.ts`
- Modificar: `frontend/src/store/selectors.ts`
- Modificar: `frontend/src/store/workspace.tsx`
- Crear: `frontend/src/views/Conversation.tsx`
- Crear: `frontend/src/views/Channels.tsx`
- Modificar: `frontend/src/views/Team.tsx`, `frontend/src/App.tsx`,
  `frontend/src/components/Palette.tsx`, `frontend/src/index.css`
- Tests: `frontend/src/store/selectors.test.ts`, crear `frontend/src/views/Channels.test.tsx`

**Interfaces:**
- Produce:
  - `types.ts`: `export type Channel = { id: string; kind: 'general' | 'group'; title: string; participantIds: string[]; ownerIds: string[]; messages: Message[] }`;
    `Focus` suma `{ type: 'channel'; id: string }`; `ChatSession` suma `isGroup: boolean`.
  - `selectors.ts`: `generalThreadId(workspaceId: Id): Id`,
    `buildChannels(entities: Entities, viewer: Viewer): Channel[]`.
  - Store (`useDomain`): `channels: Channel[]`, `openChannel(id: string): void`. Store
    (`useUi`): `channelId: string | null`.
  - Acción `{ type: 'send-message'; threadId: string; body: string }`.
  - `Conversation.tsx`: `export function Conversation(props: ConversationProps)` con
    `ConversationProps = { threadIds: string[]; messages: Message[]; draftKey: string; label: string; emptyText: string; send: (body: string) => void }`.
    Las tareas 5 a 7 le suman props.
  - `Channels.tsx`: `ChannelList` y `ChannelPanel`.

- [ ] **Paso 1: tests que fallan (selectores)**

En `store/selectors.test.ts`, agregar:

```ts
describe('buildChannels', () => {
  const participants = (threadId: string, ...ids: string[]) =>
    ids.map((actorId, i) => ({ threadId, actorId, actorKind: 'user' as const, role: i === 0 ? ('owner' as const) : ('watcher' as const) }))

  it('puts General first, then only titled chats the viewer can see, oldest first', () => {
    const general = { ...thread(generalThreadId('ws-1'), 'project'), title: 'General', visibility: 'team' as const }
    const entities = entitiesWith({
      users: [user('user-1'), user('user-2'), user('user-3')],
      threads: [
        { ...thread('group-b', 'chat'), title: 'B', createdAt: '2026-01-02T00:00:00Z' },
        { ...thread('group-a', 'chat'), title: 'A', createdAt: '2026-01-01T00:00:00Z' },
        thread('direct-1', 'chat'),
        { ...thread('group-hidden', 'chat', 'user-2'), title: 'Hidden' },
        general,
      ],
      threadParticipants: [
        ...participants('group-a', 'user-1', 'user-2'),
        ...participants('group-b', 'user-1'),
        ...participants('direct-1', 'user-1', 'user-2'),
        ...participants('group-hidden', 'user-2', 'user-3'),
      ],
    })
    const viewer = viewerFor(entities, 'user-1')
    const channels = buildChannels(entities, viewer)
    expect(channels.map((c) => [c.id, c.kind, c.title])).toEqual([
      [generalThreadId('ws-1'), 'general', 'General'],
      ['group-a', 'group', 'A'],
      ['group-b', 'group', 'B'],
    ])
    expect(channels[1].participantIds).toEqual(['user-1', 'user-2'])
    expect(channels[1].ownerIds).toEqual(['user-1'])
  })

  it('General lists every workspace member and nobody owns it', () => {
    const general = { ...thread(generalThreadId('ws-1'), 'project'), title: 'General', visibility: 'team' as const }
    const entities = entitiesWith({ users: [user('user-1'), user('user-2')], threads: [general] })
    const [channel] = buildChannels(entities, viewerFor(entities, 'user-1'))
    expect(channel.participantIds.sort()).toEqual(['user-1', 'user-2'])
    expect(channel.ownerIds).toEqual([])
  })

  it('no General in the snapshot means no General channel', () => {
    const entities = entitiesWith({})
    expect(buildChannels(entities, viewerFor(entities, 'user-1'))).toEqual([])
  })
})
```

Imports del archivo: sumar `buildChannels, generalThreadId` desde `./selectors`.
(`viewerFor(entities, userId)` es la de `domain/visibility`; si el test ya importa otra
firma, usar la de `domain/visibility`.)

- [ ] **Paso 2: correr y ver que fallan**

Run: `cd frontend && npx vitest --run src/store/selectors.test.ts`
Esperado: FAIL, `buildChannels` no existe.

- [ ] **Paso 3: implementar selectores y tipos**

`types.ts`:

```ts
export type Focus =
  | { type: 'project' }
  | { type: 'task'; id: string }
  | { type: 'file'; path: string }
  | { type: 'member'; id: string }
  | { type: 'channel'; id: string }
  | { type: 'pr'; number: number }

/** General or a group: a conversation shown in Team's Channels section. */
export type Channel = {
  id: string
  kind: 'general' | 'group'
  title: string
  participantIds: string[]
  /** People with role owner (who may remove others). Empty for General. */
  ownerIds: string[]
  messages: Message[]
}
```

y `ChatSession` suma `isGroup: boolean`.

`selectors.ts`:

```ts
/** Mirrors `domain.GeneralThreadID` on the server (shared/entities.md, threads). */
export function generalThreadId(workspaceId: Id): Id {
  return `thread-general-${workspaceId}`
}

/** A chat thread with a title is a group; without one it is a one-to-one chat. */
export function isGroupThread(thread: Entities['threads'][Id]): boolean {
  return thread.kind === 'chat' && Boolean(thread.title?.trim())
}

/** General first, then the viewer's groups oldest first. Never agents, never 1:1 chats. */
export function buildChannels(entities: Entities, viewer: Viewer): Channel[] {
  const channels: Channel[] = []
  const general = entities.threads[generalThreadId(entities.workspace.id)]
  if (general && canSeeThread(entities, general, viewer)) {
    channels.push({
      id: general.id,
      kind: 'general',
      title: general.title ?? 'General',
      participantIds: entities.workspaceMemberIds.filter((id) => entities.users[id]),
      ownerIds: [],
      messages: threadMessages(entities, general.id),
    })
  }
  const groups = Object.values(entities.threads)
    .filter((t) => isGroupThread(t) && canSeeThread(entities, t, viewer))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  for (const t of groups) {
    const people = (entities.participantsByThread[t.id] ?? []).filter((p) => p.actorKind === 'user')
    channels.push({
      id: t.id,
      kind: 'group',
      title: t.title!.trim(),
      participantIds: people.map((p) => p.actorId),
      ownerIds: people.filter((p) => p.role === 'owner').map((p) => p.actorId),
      messages: threadMessages(entities, t.id),
    })
  }
  return channels
}
```

En `buildChat`, el objeto devuelto suma `isGroup: isGroupThread(thread)`. Importar
`canSeeThread` (ya se importa) y `Channel` desde `../types`.

- [ ] **Paso 4: correr los tests de selectores**

Run: `cd frontend && npx vitest --run src/store/selectors.test.ts`
Esperado: PASS.

- [ ] **Paso 5: tests que fallan (vista)**

`frontend/src/views/Channels.test.tsx`:

```tsx
import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { thread, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const GENERAL = 'thread-general-ws-1'
const general = { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const }

async function team() {
  const { Team } = await import('./Team')
  return (
    <div data-scroll-root>
      <Team />
    </div>
  )
}

describe('Channels in Team', () => {
  it('lists General above People and opens it', async () => {
    const ctx = await bootWorkspace({ users: [user('user-1', 'Ana'), user('user-2', 'Beto')], threads: [general] }, team)
    const list = screen.getByRole('navigation', { name: 'Conversations' })
    const headings = within(list).getAllByRole('heading').map((h) => h.textContent)
    expect(headings[0]).toMatch(/^Channels/)
    expect(headings[1]).toMatch(/^People/)
    fireEvent.click(within(list).getByRole('button', { name: /General/ }))
    expect(ctx.store.channelId).toBe(GENERAL)
    expect(screen.getByRole('heading', { level: 1, name: 'General' })).toBeTruthy()
    expect(screen.getByText('2 people')).toBeTruthy()
  })

  it('sends a message to General with the thread id', async () => {
    const ctx = await bootWorkspace({ threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    ctx.client.mutated = []
    const box = screen.getByRole('textbox', { name: 'Message General' })
    fireEvent.change(box, { target: { value: '  hello team  ' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(ctx.client.mutated.at(-1)![0]).toMatchObject({ op: 'message.create', payload: { threadId: GENERAL, body: 'hello team' } })
  })

  it('opening a person clears the channel and back', async () => {
    const ctx = await bootWorkspace({ users: [user('user-1'), user('user-2', 'Beto')], threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    await act(async () => ctx.store.openMember('user-2'))
    expect(ctx.store.channelId).toBeNull()
    expect(ctx.store.memberId).toBe('user-2')
    await act(async () => ctx.store.openChannel(GENERAL))
    expect(ctx.store.memberId).toBeNull()
    expect(ctx.store.focus).toEqual({ type: 'channel', id: GENERAL })
  })

  it('shows no Channels section items when the workspace has no General', async () => {
    await bootWorkspace({}, team)
    expect(screen.queryByRole('button', { name: /General/ })).toBeNull()
  })
})
```

Si `ctx.client` no está en lo que devuelve `bootWorkspace`, se devuelve en el mismo objeto
(`client` ya está). Si el snapshot de test no trae `workspaceMemberIds` para `user-2`,
revisar cómo `fromSnapshot` los arma (`users` del snapshot) y ajustar el fixture, no el
selector.

- [ ] **Paso 6: correr y ver que fallan**

Run: `cd frontend && npx vitest --run src/views/Channels.test.tsx`
Esperado: FAIL.

- [ ] **Paso 7: implementar store**

En `workspace.tsx`:

1. `UiState` e `initialUi` suman `channelId: string | null` (inicial `null`). `Store` suma
   `channelId: string | null`, `channels: Channel[]`, `openChannel: (id: string) => void`.
   `Domain` suma `'channels' | 'openChannel'`; `Ui` suma `'channelId'`; `useWorkspace`
   copia `channelId: ui.channelId`; `uiValue` incluye `channelId: ui.channelId`.
2. `Action` suma `| { type: 'send-message'; threadId: string; body: string }` y
   `| { type: 'open-channel'; id: string }`.
3. Derivado, junto a `chatsForDomain`:

```ts
  const channels = useMemo(
    () => (viewer ? buildChannels(entities, viewerFor(entities, viewer.userId)) : []),
    [entities, viewer],
  )
```

   (usar la misma forma de obtener el `Viewer` completo que ya usa `visibleIds`; si
   `visibleChatIds` recibe `viewer` tal cual, pasar ese mismo valor).
4. Navegación:

```ts
  const openChannel = useStableCallback((id: string) => {
    setUi((prev) => ({ ...prev, view: 'team', channelId: id, memberId: null, focus: { type: 'channel', id }, paletteOpen: false, prompt: null }))
  })
```

   `openMember` pasa a setear también `channelId: null`. En `openView`, cuando
   `view === 'team'` y `prev.channelId` no es null, mantener el canal:
   `if (view === 'team') focus = prev.channelId ? { type: 'channel', id: prev.channelId } : { type: 'member', id: memberId ?? currentUserId ?? '' }`
   y `memberId` queda `prev.channelId ? null : prev.memberId ?? currentUserId`.
5. `dispatch`:

```ts
      case 'open-channel':
        openChannel(action.id)
        return
      case 'send-message': {
        const body = action.body.trim()
        if (!body) return
        mutate([makeOp(author(), 'message.create', localId('msg'), { threadId: action.threadId, body })])
        composerApi.setChatDraft(action.threadId, '')
        return
      }
```

6. `domainValue` suma `channels, openChannel` (y en deps).

- [ ] **Paso 8: implementar `Conversation.tsx`**

Mover `DirectMessage`, `MESSAGE_ESTIMATE` y el composer de `Team.tsx` a
`views/Conversation.tsx`, generalizados:

```tsx
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { displayName, relativeTime } from '../lib/names'
import { useChatDraft, useComposerFocus } from '../store/composer'
import { useDomain, useUi } from '../store/workspace'
import { Avatar } from '../components/ui'
import { VirtualList } from '../components/VirtualList'
import type { Member, Message } from '../types'

const MESSAGE_ESTIMATE = 72

export type ConversationProps = {
  /** Threads whose messages are shown (a 1:1 may span two threads). */
  threadIds: string[]
  messages: Message[]
  /** Composer draft key: the teammate id for a 1:1, the thread id for a channel. */
  draftKey: string
  /** Accessible name and placeholder of the composer, e.g. "Message General". */
  label: string
  emptyText: string
  send: (body: string) => void
}

export function Conversation({ messages, draftKey, label, emptyText, send }: ConversationProps) {
  const { index, currentUserId } = useDomain()
  const key = useCallback((i: number) => messages[i].id, [messages])
  const estimate = useCallback(() => MESSAGE_ESTIMATE, [])
  const render = useCallback(
    (i: number) => (
      <ChatMessage message={messages[i]} author={index.membersById.get(messages[i].authorId)} mine={messages[i].authorId === currentUserId} />
    ),
    [messages, index, currentUserId],
  )
  return (
    <section className="direct-chat">
      <h2>Messages</h2>
      <div className="direct-thread">
        {messages.length === 0 && <div className="empty">{emptyText}</div>}
        <VirtualList count={messages.length} getKey={key} estimateSize={estimate} renderRow={render} />
      </div>
      <Composer draftKey={draftKey} label={label} send={send} />
    </section>
  )
}
```

`ChatMessage` es el `DirectMessage` actual con otro nombre (mismo cuerpo, incluida la
edición). `Composer` es el `DirectComposer` actual con estas diferencias: recibe
`draftKey`, `label` y `send`; el `onSubmit` hace `if (draft.trim()) send(draft)`; el
textarea usa `aria-label={label}` y `placeholder={label}`, y `onChange` despacha
`set-chat-draft` con `sessionId: draftKey`. Mantener `memo` y `directComposerRenderCount`
(renombrado `composerRenderCount` y re-exportado desde `Team.tsx` con el nombre viejo si
algún test lo importa: `export { composerRenderCount as directComposerRenderCount } from './Conversation'`).

En `Team.tsx`, la sección `canChat` pasa a:

```tsx
          {canChat && (
            <Conversation
              threadIds={directIds}
              messages={messages}
              draftKey={selected.id}
              label={`Message ${selected.name}`}
              emptyText={`No messages with ${selected.name} yet.`}
              send={(body) => dispatch({ type: 'send-direct', memberId: selected.id, body })}
            />
          )}
```

donde `directIds` son los ids de `chats.filter((c) => !c.isGroup && isDirectBetween(...))`
(el mismo filtro que arma `messages`, que también suma `!c.isGroup`).

- [ ] **Paso 9: implementar `Channels.tsx` y conectarlo a Team**

```tsx
import { useWorkspace } from '../store/workspace'
import type { Channel } from '../types'
import { Conversation } from './Conversation'

export function ChannelList({ channels, selectedId, onOpen }: { channels: Channel[]; selectedId: string | null; onOpen: (id: string) => void }) {
  return (
    <>
      <h2>Channels</h2>
      {channels.map((c) => (
        <button key={c.id} type="button" className={`person-row channel-row${selectedId === c.id ? ' on' : ''}`} onClick={() => onOpen(c.id)}>
          <span className="channel-mark" aria-hidden>
            #
          </span>
          <div>
            <b>{c.title}</b>
          </div>
        </button>
      ))}
    </>
  )
}

export function ChannelPanel({ channel }: { channel: Channel }) {
  const { dispatch } = useWorkspace()
  const people = channel.participantIds.length
  return (
    <div className="session">
      <div className="channel-head">
        <h1>{channel.title}</h1>
        <p className="lead">{people === 1 ? '1 person' : `${people} people`}</p>
      </div>
      <Conversation
        threadIds={[channel.id]}
        messages={channel.messages}
        draftKey={channel.id}
        label={`Message ${channel.title}`}
        emptyText={`No messages in ${channel.title} yet.`}
        send={(body) => dispatch({ type: 'send-message', threadId: channel.id, body })}
      />
    </div>
  )
}
```

En `Team.tsx`: `const { ..., channels, channelId, openChannel } = useWorkspace()`;
`const channel = channels.find((c) => c.id === channelId)`. El contenedor de la lista pasa a
`<nav className="team-list" aria-label="Conversations">` y arriba de "People" va
`<ChannelList channels={channels} selectedId={channel?.id ?? null} onOpen={openChannel} />`
seguido de `<h2 style={{ marginTop: 18 }}>People …`. `selected` solo se calcula si no hay
canal: `const selected = channel ? undefined : index.membersById.get(...)`. El panel
derecho: `{channel ? <ChannelPanel channel={channel} /> : selected && (<div className="session">…)}`.
Las personas dejan de marcarse `on` cuando hay canal.

- [ ] **Paso 10: breadcrumb y paleta**

`App.tsx`: `const { ..., channels } = useDomain()`; antes de `focusedMember`:
`const focusedChannel = focus.type === 'channel' ? channels.find((c) => c.id === focus.id) : undefined`
y en `crumb` sumar el caso `: focusedChannel ? focusedChannel.title` antes de `focusedMember`.

`Palette.tsx`: tomar `channels` y `openChannel` de `useWorkspace()` y sumar al índice, después
de las acciones:

```ts
      ...channels.map((c) =>
        make({ id: `channel-${c.id}`, label: `Go to ${c.title}`, hint: c.kind === 'general' ? 'channel' : 'group', group: 'Channels', run: () => openChannel(c.id) }),
      ),
```

(Copy de la paleta en inglés, como el resto. El comando `New group` se agrega en la tarea
4, cuando existe el diálogo.)

`index.css`: sumar

```css
.channel-mark {
  width: 16px;
  text-align: center;
  color: var(--text-3);
  font-weight: 600;
}

.channel-head {
  margin-bottom: 12px;
}
```

- [ ] **Paso 11: correr todo**

Run: `cd frontend && npx tsc -b && npx vitest --run && npm run lint`
Esperado: PASS (incluidos `Team.test.tsx`, `virtualLists.test.tsx` y los de render de 7.x).

- [ ] **Paso 12: commit**

```bash
git add frontend
git commit -m "feat(frontend): canal General en Team con su conversación, breadcrumb y paleta (fase 5)"
```

Reconstruir el frontend, relanzar el desktop y frenar para revisión.

---

### Tarea 4: Grupos

**Archivos:**
- Modificar: `frontend/src/types.ts` (`PromptKind` suma `'new-group'`)
- Modificar: `frontend/src/store/selectors.ts` (`directThreadId` ignora grupos)
- Modificar: `frontend/src/store/workspace.tsx` (acciones de grupo)
- Crear: `frontend/src/components/GroupDialogs.tsx`
- Modificar: `frontend/src/views/Channels.tsx`, `frontend/src/components/Overlays.tsx`,
  `frontend/src/components/Palette.tsx`
- Modificar: `desktop/internal/syncsvc/loop.go`, `desktop/internal/syncsvc/live_test.go`
- Tests: crear `frontend/src/components/GroupDialogs.test.tsx`; sumar a
  `frontend/src/store/selectors.test.ts`

**Interfaces:**
- Consume: `Channel`, `openChannel`, `Dialog` (`components/Dialog.tsx`), `generalThreadId`.
- Produce: acciones
  `{ type: 'create-group'; title: string; memberIds: string[] }`,
  `{ type: 'rename-group'; threadId: string; title: string }`,
  `{ type: 'add-group-member'; threadId: string; memberId: string }`,
  `{ type: 'remove-group-member'; threadId: string; memberId: string }`;
  `NewGroupDialog`, `GroupMembersDialog`.

- [ ] **Paso 1: test que falla (desktop)**

En `desktop/internal/syncsvc/live_test.go`:

```go
func TestParticipantAddRefreshesSnapshot(t *testing.T) {
	srv, w, rec, _ := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	before := srv.SnapshotCalls()
	srv.Push(raw(`{"id":"p1","seq":1,"op":"thread.participant.add","entityId":"group-1","payload":{"actorId":"user-9"}}`))
	rec.waitFor(t, "resync status", func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return ok && s.Resync
	})
	if srv.SnapshotCalls() <= before {
		t.Fatal("snapshot was not refetched")
	}
}

func TestOtherOpsDoNotRefreshSnapshot(t *testing.T) {
	srv, w, rec, _ := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	before := srv.SnapshotCalls()
	srv.Push(raw(`{"id":"m1","seq":1,"op":"message.create","entityId":"msg-1","payload":{}}`))
	rec.waitEvent(t, syncsvc.EventOps)
	if srv.SnapshotCalls() != before {
		t.Fatal("a plain op refetched the snapshot")
	}
}
```

Run: `cd desktop && go test ./internal/syncsvc -run 'ParticipantAdd|OtherOps' -v`
Esperado: FAIL en el primero.

- [ ] **Paso 2: implementar (desktop)**

En `loop.go`, `storeAndEmit`: ampliar el struct `head` con `Op string \`json:"op"\``, y
después de `w.cfg.Emit.Emit(EventOps, ops)`:

```go
	// Someone joined a thread. If it is this user, the server only now lets them see it,
	// and its earlier ops (the thread itself, its messages) were never sent here: the
	// snapshot is the only way to get them. Joins are rare, so refresh on any.
	if joined {
		_ = w.Refresh(ctx)
		return nil
	}
	w.compact(ctx)
```

con `joined := false` antes del loop y, dentro del loop,
`if head.Op == "thread.participant.add" { joined = true }`. (Reemplaza el `w.compact(ctx)`
final.)

Run: `cd desktop && go test ./...`
Esperado: PASS.

- [ ] **Paso 3: tests que fallan (frontend)**

En `selectors.test.ts`:

```ts
describe('directThreadId', () => {
  it('ignores a titled chat between the same two people', () => {
    const entities = entitiesWith({
      users: [user('user-1'), user('user-2')],
      threads: [{ ...thread('group-1', 'chat'), title: 'Pair', createdAt: '2026-01-01T00:00:00Z' }, { ...thread('direct-1', 'chat'), createdAt: '2026-01-02T00:00:00Z' }],
      threadParticipants: [
        { threadId: 'group-1', actorId: 'user-1', actorKind: 'user', role: 'owner' },
        { threadId: 'group-1', actorId: 'user-2', actorKind: 'user', role: 'watcher' },
        { threadId: 'direct-1', actorId: 'user-1', actorKind: 'user', role: 'owner' },
        { threadId: 'direct-1', actorId: 'user-2', actorKind: 'user', role: 'watcher' },
      ],
    })
    expect(directThreadId(entities, 'user-1', 'user-2')).toBe('direct-1')
  })
})
```

`frontend/src/components/GroupDialogs.test.tsx`:

```tsx
import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { agent, thread, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const GENERAL = 'thread-general-ws-1'
const people = [user('user-1', 'Ana'), user('user-2', 'Beto'), user('user-3', 'Caro')]
const group = (owner = 'user-1') => ({
  threads: [
    { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const },
    { ...thread('group-1', 'chat', owner), title: 'Design' },
  ],
  threadParticipants: [
    { threadId: 'group-1', actorId: owner, actorKind: 'user' as const, role: 'owner' as const },
    { threadId: 'group-1', actorId: owner === 'user-1' ? 'user-2' : 'user-1', actorKind: 'user' as const, role: 'watcher' as const },
  ],
})

async function teamAndOverlays() {
  const [{ Team }, { Overlays }] = await Promise.all([import('../views/Team'), import('./Overlays')])
  return (
    <div data-scroll-root>
      <Team />
      <Overlays />
    </div>
  )
}

describe('New group', () => {
  it('creates a titled private chat with the chosen people in one op and opens it', async () => {
    const ctx = await bootWorkspace({ users: people, agents: [agent('agent-1', 'Bot')] }, teamAndOverlays)
    fireEvent.click(screen.getByRole('button', { name: 'New group' }))
    const dialog = screen.getByRole('dialog', { name: 'New group' })
    expect(within(dialog).queryByText('Bot')).toBeNull()
    expect(within(dialog).queryByRole('checkbox', { name: 'Ana' })).toBeNull()
    const create = within(dialog).getByRole('button', { name: 'Create group' })
    expect(create).toHaveProperty('disabled', true)
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Group name' }), { target: { value: '  Design  ' } })
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Beto' }))
    ctx.client.mutated = []
    fireEvent.click(create)
    const [op] = ctx.client.mutated.at(-1)!
    expect(op).toMatchObject({ op: 'thread.create', payload: { kind: 'chat', title: 'Design', visibility: 'private', participantIds: ['user-2'] } })
    expect(ctx.store.channelId).toBe(op.entityId)
  })

  it('does not create a group with a blank name', async () => {
    await bootWorkspace({ users: people }, teamAndOverlays)
    fireEvent.click(screen.getByRole('button', { name: 'New group' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Group name' }), { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: 'Create group' })).toHaveProperty('disabled', true)
  })
})

describe('Group members', () => {
  it('the owner can add, remove others, rename and leave', async () => {
    const ctx = await bootWorkspace({ users: people, ...group('user-1') }, teamAndOverlays)
    await act(async () => ctx.store.openChannel('group-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Members' }))
    const dialog = screen.getByRole('dialog', { name: 'Members of Design' })
    ctx.client.mutated = []
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Beto' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Caro' }))
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Group name' }), { target: { value: 'Design team' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename' }))
    expect(ctx.client.mutated.flat().map((o) => [o.op, o.payload])).toEqual([
      ['thread.participant.remove', { actorId: 'user-2' }],
      ['thread.participant.add', { actorId: 'user-3', actorKind: 'user' }],
      ['thread.update', { title: 'Design team' }],
    ])
  })

  it('a watcher cannot remove others but can leave, which goes back to General', async () => {
    const ctx = await bootWorkspace({ users: people, ...group('user-2') }, teamAndOverlays)
    await act(async () => ctx.store.openChannel('group-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Members' }))
    const dialog = screen.getByRole('dialog', { name: 'Members of Design' })
    expect(within(dialog).queryByRole('button', { name: /^Remove / })).toBeNull()
    ctx.client.mutated = []
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave group' }))
    expect(ctx.client.mutated.at(-1)![0]).toMatchObject({ op: 'thread.participant.remove', payload: { actorId: 'user-1' } })
    expect(ctx.store.channelId).toBe(GENERAL)
  })

  it('General has no Members button', async () => {
    const ctx = await bootWorkspace({ users: people, ...group() }, teamAndOverlays)
    await act(async () => ctx.store.openChannel(GENERAL))
    expect(screen.queryByRole('button', { name: 'Members' })).toBeNull()
  })
})
```

Run: `cd frontend && npx vitest --run src/components/GroupDialogs.test.tsx src/store/selectors.test.ts`
Esperado: FAIL.

- [ ] **Paso 4: implementar selectores y acciones**

`selectors.ts`, en `directThreadId`, sumar `.filter((t) => t.kind === 'chat' && !isGroupThread(t))`
en lugar de `.filter((t) => t.kind === 'chat')`.

`types.ts`: `PromptKind` suma `| 'new-group'`.

`workspace.tsx`, `Action` suma las cuatro acciones de "Produce" y `dispatch`:

```ts
      case 'create-group': {
        const title = action.title.trim()
        if (!title || !currentUserId) return
        const threadId = localId('thread')
        const participantIds = action.memberIds.filter((id) => id !== currentUserId && entities.users[id])
        mutate([makeOp(author(), 'thread.create', threadId, { kind: 'chat', title, visibility: 'private', participantIds })])
        openChannel(threadId)
        return
      }
      case 'rename-group': {
        const title = action.title.trim()
        if (!title) return
        mutate([makeOp(author(), 'thread.update', action.threadId, { title })])
        return
      }
      case 'add-group-member':
        mutate([makeOp(author(), 'thread.participant.add', action.threadId, { actorId: action.memberId, actorKind: 'user' })])
        return
      case 'remove-group-member': {
        mutate([makeOp(author(), 'thread.participant.remove', action.threadId, { actorId: action.memberId })])
        if (action.memberId === currentUserId) openChannel(generalThreadId(entities.workspace.id))
        return
      }
```

(`openChannel` a un id que todavía no está en `channels` es válido: la vista muestra el
canal cuando llega el eco del server. Mientras tanto Team no muestra panel.)

- [ ] **Paso 5: implementar diálogos**

`frontend/src/components/GroupDialogs.tsx`:

```tsx
import { useState } from 'react'
import { displayName } from '../lib/names'
import { useWorkspace } from '../store/workspace'
import type { Channel } from '../types'
import { Dialog } from './Dialog'

export function NewGroupDialog({ onClose }: { onClose: () => void }) {
  const { workspace, currentUserId, dispatch } = useWorkspace()
  const [title, setTitle] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const people = workspace.members.filter((m) => m.kind === 'human' && m.id !== currentUserId)
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  return (
    <Dialog label="New group" onClose={onClose}>
      <form
        className="modal-body"
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim()) return
          dispatch({ type: 'create-group', title, memberIds: [...picked] })
          onClose()
        }}
      >
        <input autoFocus aria-label="Group name" placeholder="Group name" value={title} onChange={(e) => setTitle(e.target.value)} />
        <fieldset className="pick-people">
          <legend>People</legend>
          {people.map((m) => (
            <label key={m.id}>
              <input type="checkbox" checked={picked.has(m.id)} onChange={() => toggle(m.id)} />
              {displayName(m)}
            </label>
          ))}
          {people.length === 0 && <div className="empty">Nobody else in this workspace yet.</div>}
        </fieldset>
        <div className="composer-row">
          <span />
          <button className="btn primary" type="submit" disabled={!title.trim()}>
            Create group
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export function GroupMembersDialog({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  const { workspace, index, currentUserId, dispatch } = useWorkspace()
  const [title, setTitle] = useState(channel.title)
  const isOwner = channel.ownerIds.includes(currentUserId)
  const inGroup = new Set(channel.participantIds)
  const others = workspace.members.filter((m) => m.kind === 'human' && !inGroup.has(m.id))
  return (
    <Dialog label={`Members of ${channel.title}`} onClose={onClose}>
      <div className="modal-body">
        <form
          className="composer-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (title.trim() && title.trim() !== channel.title) dispatch({ type: 'rename-group', threadId: channel.id, title })
          }}
        >
          <input aria-label="Group name" value={title} onChange={(e) => setTitle(e.target.value)} />
          <button className="btn" type="submit" disabled={!title.trim()}>
            Rename
          </button>
        </form>
        <h2>In this group</h2>
        {channel.participantIds.map((id) => {
          const m = index.membersById.get(id)
          const name = m ? displayName(m) : id
          return (
            <div key={id} className="row-btn">
              <span>
                {name}
                {channel.ownerIds.includes(id) && <span className="mute"> · owner</span>}
              </span>
              {isOwner && id !== currentUserId && (
                <button className="btn" type="button" aria-label={`Remove ${name}`} onClick={() => dispatch({ type: 'remove-group-member', threadId: channel.id, memberId: id })}>
                  Remove
                </button>
              )}
            </div>
          )
        })}
        {others.length > 0 && <h2>Add people</h2>}
        {others.map((m) => (
          <div key={m.id} className="row-btn">
            <span>{displayName(m)}</span>
            <button className="btn" type="button" aria-label={`Add ${displayName(m)}`} onClick={() => dispatch({ type: 'add-group-member', threadId: channel.id, memberId: m.id })}>
              Add
            </button>
          </div>
        ))}
        <div className="composer-row">
          <span />
          <button
            className="btn danger"
            type="button"
            onClick={() => {
              dispatch({ type: 'remove-group-member', threadId: channel.id, memberId: currentUserId })
              onClose()
            }}
          >
            Leave group
          </button>
        </div>
      </div>
    </Dialog>
  )
}
```

`ChannelList` suma, después del `h2`, el botón
`<button className="btn" type="button" onClick={onNew}>New group</button>` (prop nueva
`onNew: () => void`; Team pasa `() => dispatch({ type: 'set-prompt', prompt: 'new-group' })`).

`ChannelPanel`: si `channel.kind === 'group'`, el encabezado suma
`<button className="btn" type="button" onClick={() => setMembersOpen(true)}>Members</button>`
y `{membersOpen && <GroupMembersDialog channel={channel} onClose={() => setMembersOpen(false)} />}`
(`const [membersOpen, setMembersOpen] = useState(false)`).

`Overlays.tsx`: `{prompt === 'new-group' && <NewGroupDialog onClose={() => dispatch({ type: 'set-prompt', prompt: null })} />}`.

`Palette.tsx`: sumar a las acciones
`make({ id: 'new-group', label: 'New group', group: 'Actions', run: () => dispatch({ type: 'set-prompt', prompt: 'new-group' }) })`.

`index.css`:

```css
.pick-people {
  display: grid;
  gap: 6px;
  margin: 10px 0;
  padding: 0;
  border: 0;
}

.pick-people legend {
  color: var(--text-3);
  font-size: 11px;
  margin-bottom: 4px;
}

.pick-people label {
  display: flex;
  align-items: center;
  gap: 8px;
}
```

- [ ] **Paso 6: correr todo**

Run: `cd frontend && npx tsc -b && npx vitest --run && npm run lint`
Esperado: PASS.

- [ ] **Paso 7: commit**

```bash
git add frontend desktop
git commit -m "feat: grupos privados con miembros, renombrar y salir; el desktop refresca al sumar a alguien (fase 5)"
```

Reconstruir, relanzar el desktop y frenar para revisión.

---

### Tarea 5: No leídos

**Archivos:**
- Modificar: `frontend/src/types.ts` (`Unread`, `UnreadIndex`)
- Modificar: `frontend/src/store/selectors.ts` (`buildUnread`)
- Modificar: `frontend/src/store/workspace.tsx` (`unread`, acción `mark-read`)
- Modificar: `frontend/src/views/Conversation.tsx` (marca al abrir y al llegar mensajes)
- Modificar: `frontend/src/views/Channels.tsx`, `frontend/src/views/Team.tsx`,
  `frontend/src/components/Sidebar.tsx`, `frontend/src/index.css`
- Tests: `frontend/src/store/selectors.test.ts`, crear `frontend/src/store/unread.test.tsx`

**Interfaces:**
- Consume: `Channel`, `buildChat`, `isGroupThread`.
- Produce:
  - `types.ts`: `export type Unread = { count: number; mentioned: boolean }`,
    `export type UnreadIndex = { byThread: Record<string, Unread>; byMember: Record<string, Unread>; total: Unread }`.
  - `selectors.ts`: `buildUnread(entities: Entities, threadIds: Id[], viewerId: Id, mentions: (body: string, userId: Id) => boolean): UnreadIndex`.
    En esta tarea se pasa `() => false`; la tarea 6 pasa `mentionsUser`.
  - Store: `unread: UnreadIndex` en `useDomain`; acción `{ type: 'mark-read'; threadIds: string[] }`.
  - `UnreadBadge({ unread }: { unread: Unread | undefined })` en `components/ui.tsx`.

- [ ] **Paso 1: tests que fallan (selector)**

```ts
describe('buildUnread', () => {
  const msg = (id: string, threadId: string, authorId: string, createdAt: string, body = 'hi') => ({ id, threadId, authorId, authorKind: 'user' as const, body, createdAt })
  const base = () =>
    entitiesWith({
      users: [user('user-1'), user('user-2')],
      threads: [thread('g', 'chat'), thread('d', 'chat')],
      threadParticipants: [
        { threadId: 'g', actorId: 'user-1', actorKind: 'user', role: 'owner' },
        { threadId: 'd', actorId: 'user-1', actorKind: 'user', role: 'owner' },
        { threadId: 'd', actorId: 'user-2', actorKind: 'user', role: 'watcher' },
      ],
      messages: [
        msg('m1', 'g', 'user-2', '2026-01-01T00:00:01Z'),
        msg('m2', 'g', 'user-1', '2026-01-01T00:00:02Z'),
        msg('m3', 'g', 'user-2', '2026-01-01T00:00:03Z'),
        msg('m4', 'd', 'user-2', '2026-01-01T00:00:04Z'),
      ],
      threadReads: [{ threadId: 'g', userId: 'user-1', lastReadAt: '2026-01-01T00:00:01Z' }],
    })

  it('counts only other people messages after my last read', () => {
    const u = buildUnread(base(), ['g', 'd'], 'user-1', () => false)
    expect(u.byThread.g).toEqual({ count: 1, mentioned: false })
    expect(u.byThread.d).toEqual({ count: 1, mentioned: false })
    expect(u.total).toEqual({ count: 2, mentioned: false })
  })

  it('attributes a one-to-one chat to the other person', () => {
    const u = buildUnread(base(), ['g', 'd'], 'user-1', () => false)
    expect(u.byMember['user-2']).toEqual({ count: 1, mentioned: false })
    expect(u.byMember['user-1']).toBeUndefined()
  })

  it('flags a mention and never counts my own messages', () => {
    const u = buildUnread(base(), ['g'], 'user-1', (body) => body === 'hi')
    expect(u.byThread.g.mentioned).toBe(true)
    const onlyMine = buildUnread(base(), ['g'], 'user-2', () => true)
    expect(onlyMine.byThread.g).toEqual({ count: 1, mentioned: true })
  })

  it('ignores reads of other people', () => {
    const e = base()
    const others = { ...e, readsByThread: { g: [{ threadId: 'g', userId: 'user-2', lastReadAt: '2027-01-01T00:00:00Z' }] } }
    expect(buildUnread(others, ['g'], 'user-1', () => false).byThread.g.count).toBe(2)
  })
})
```

Run: `cd frontend && npx vitest --run src/store/selectors.test.ts`
Esperado: FAIL.

- [ ] **Paso 2: implementar el selector**

```ts
const NO_UNREAD: Unread = { count: 0, mentioned: false }

function addUnread(a: Unread | undefined, b: Unread): Unread {
  return { count: (a?.count ?? 0) + b.count, mentioned: Boolean(a?.mentioned) || b.mentioned }
}

/** Unread state for `threadIds` from `viewerId`'s point of view: other people's messages
 * newer than the viewer's `lastReadAt` in that thread. One-to-one chats are also summed per
 * teammate, so Team can badge a person. */
export function buildUnread(
  entities: Entities,
  threadIds: Id[],
  viewerId: Id,
  mentions: (body: string, userId: Id) => boolean,
): UnreadIndex {
  const byThread: Record<Id, Unread> = {}
  const byMember: Record<Id, Unread> = {}
  let total = NO_UNREAD
  for (const threadId of threadIds) {
    const thread = entities.threads[threadId]
    if (!thread) continue
    const lastRead = (entities.readsByThread[threadId] ?? []).find((r) => r.userId === viewerId)?.lastReadAt ?? ''
    let unread = NO_UNREAD
    for (const id of entities.messageIdsByThread[threadId] ?? []) {
      const m = entities.messages[id]
      if (!m || m.authorId === viewerId || m.createdAt <= lastRead) continue
      unread = { count: unread.count + 1, mentioned: unread.mentioned || mentions(m.body, viewerId) }
    }
    byThread[threadId] = unread
    if (unread.count === 0) continue
    total = addUnread(total, unread)
    if (thread.kind === 'chat' && !isGroupThread(thread)) {
      const other = (entities.participantsByThread[threadId] ?? []).find((p) => p.actorId !== viewerId)
      if (other) byMember[other.actorId] = addUnread(byMember[other.actorId], unread)
    }
  }
  return { byThread, byMember, total }
}
```

Run: `cd frontend && npx vitest --run src/store/selectors.test.ts`
Esperado: PASS.

- [ ] **Paso 3: tests que fallan (store y vista)**

`frontend/src/store/unread.test.tsx`:

```tsx
import { act, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { thread, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const GENERAL = 'thread-general-ws-1'
const general = { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const }
const msg = (id: string, authorId: string, createdAt: string) => ({ id, threadId: GENERAL, authorId, authorKind: 'user' as const, body: 'hi', createdAt })
const snapshot = {
  users: [user('user-1'), user('user-2', 'Beto')],
  threads: [general],
  messages: [msg('m1', 'user-2', '2026-01-01T00:00:01Z'), msg('m2', 'user-2', '2026-01-01T00:00:02Z')],
}

async function app() {
  const { default: App } = await import('../App')
  return <App />
}

describe('unread', () => {
  afterEach(() => vi.restoreAllMocks())

  it('badges General and Team in the sidebar', async () => {
    await bootWorkspace(snapshot, app)
    const sidebar = document.querySelector<HTMLElement>('.sidebar')!
    expect(within(sidebar).getByLabelText('2 unread')).toBeTruthy()
  })

  it('opening the conversation with focus sends thread.read with the last message time, once', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const ctx = await bootWorkspace(snapshot, app)
    ctx.client.mutated = []
    await act(async () => ctx.store.openChannel(GENERAL))
    const reads = ctx.client.mutated.flat().filter((o) => o.op === 'thread.read')
    expect(reads).toHaveLength(1)
    expect(reads[0]).toMatchObject({ entityId: GENERAL, payload: { lastReadAt: '2026-01-01T00:00:02Z' } })
    await act(async () => ctx.client.echo(reads))
    await act(async () => ctx.store.openChannel(GENERAL))
    expect(ctx.client.mutated.flat().filter((o) => o.op === 'thread.read')).toHaveLength(1)
    expect(screen.queryByLabelText('2 unread')).toBeNull()
  })

  it('does not mark as read while the window is in the background, and does on focus', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const ctx = await bootWorkspace(snapshot, app)
    ctx.client.mutated = []
    await act(async () => ctx.store.openChannel(GENERAL))
    expect(ctx.client.mutated.flat().filter((o) => o.op === 'thread.read')).toHaveLength(0)
    focus.mockReturnValue(true)
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(ctx.client.mutated.flat().filter((o) => o.op === 'thread.read')).toHaveLength(1)
  })
})
```

Run: `cd frontend && npx vitest --run src/store/unread.test.tsx`
Esperado: FAIL.

- [ ] **Paso 4: implementar store**

`workspace.tsx`:

```ts
  const conversationIds = useMemo(
    () => [...channels.map((c) => c.id), ...visibleIds.filter((id) => !channels.some((c) => c.id === id))],
    [channels, visibleIds],
  )
  const unread = useMemo(
    () => buildUnread(entities, conversationIds, currentUserId ?? '', () => false),
    // Messages and reads only: presence and UI changes never recount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entities.messages, entities.messageIdsByThread, entities.readsByThread, entities.participantsByThread, conversationIds, currentUserId],
  )
```

`Domain`/`Store` suman `unread: UnreadIndex` (y `domainValue` + deps). `Action` suma
`| { type: 'mark-read'; threadIds: string[] }` y:

```ts
      case 'mark-read': {
        if (!currentUserId) return
        const ops: AnyOp[] = []
        for (const threadId of action.threadIds) {
          const ids = entities.messageIdsByThread[threadId] ?? []
          const last = ids.length ? entities.messages[ids[ids.length - 1]]?.createdAt : undefined
          const read = (entities.readsByThread[threadId] ?? []).find((r) => r.userId === currentUserId)?.lastReadAt ?? ''
          if (last && last > read && !pendingReadRef.current.has(`${threadId}@${last}`)) {
            pendingReadRef.current.add(`${threadId}@${last}`)
            ops.push(makeOp(author(), 'thread.read', threadId, { lastReadAt: last }))
          }
        }
        if (ops.length) mutate(ops)
        return
      }
```

con `const pendingReadRef = useRef(new Set<string>())` junto a los otros refs (evita
mandar dos veces la misma lectura antes del eco).

- [ ] **Paso 5: marcar desde la conversación**

En `Conversation.tsx`:

```tsx
  const { dispatch } = useUi()
  const lastId = messages.at(-1)?.id
  const idsKey = threadIds.join('|')
  useEffect(() => {
    const mark = () => {
      if (document.hasFocus()) dispatch({ type: 'mark-read', threadIds })
    }
    mark()
    window.addEventListener('focus', mark)
    return () => window.removeEventListener('focus', mark)
    // Re-run when the conversation changes or a new message arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, lastId, dispatch])
```

- [ ] **Paso 6: badges**

`components/ui.tsx`:

```tsx
export function UnreadBadge({ unread }: { unread: Unread | undefined }) {
  if (!unread || unread.count === 0) return null
  if (unread.mentioned) {
    return (
      <span className="badge mention" aria-label={`${unread.count} unread, mentions you`}>
        @
      </span>
    )
  }
  return (
    <span className="badge" aria-label={`${unread.count} unread`}>
      {unread.count}
    </span>
  )
}
```

`ChannelList` recibe `unread: UnreadIndex` y pinta `<UnreadBadge unread={unread.byThread[c.id]} />`
al final de cada botón. En `Team.tsx`, cada fila de persona suma
`<UnreadBadge unread={unread.byMember[member.id]} />`. En `Sidebar.tsx`, el botón de nav
con `item.id === 'team'` suma `<UnreadBadge unread={unread.total} />` después del label
(`const { ..., unread } = useDomain()`).

`index.css`:

```css
.badge {
  margin-left: auto;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  display: inline-grid;
  place-items: center;
  font-size: 11px;
  font-weight: 600;
  background: var(--bg-3);
  color: var(--text-2);
}

.badge.mention {
  background: var(--brass);
  color: var(--bg);
}

.person-row {
  position: relative;
}
```

(Bajo 960px, en la sidebar de iconos, `.nav-label` se oculta; el badge queda visible y
superpuesto: sumar dentro del `@media (max-width: 960px)`:
`.nav .badge { position: absolute; top: 2px; right: 4px; margin: 0; }` y
`.nav button { position: relative; }`.)

- [ ] **Paso 7: correr todo**

Run: `cd frontend && npx tsc -b && npx vitest --run && npm run lint`
Esperado: PASS. Si el test de render de 7.5/7.6 (Sidebar no se re-renderiza con un
draft) falla, es porque `unread` cambia de identidad: revisar que el `useMemo` no dependa
de nada de UI.

- [ ] **Paso 8: commit**

```bash
git add frontend
git commit -m "feat(frontend): no leídos por conversación, lectura según foco y badges en Team y la sidebar (fase 5)"
```

Reconstruir, relanzar el desktop y frenar para revisión.

---

### Tarea 6: Menciones

**Archivos:**
- Crear: `frontend/src/lib/mentions.ts`, `frontend/src/lib/mentions.test.ts`
- Modificar: `frontend/src/store/workspace.tsx` (`buildUnread` usa `mentionsUser`)
- Modificar: `frontend/src/views/Conversation.tsx` (prop `mentionCandidates`, selector `@`,
  render de tokens)
- Modificar: `frontend/src/views/Channels.tsx` (pasa candidatos), `frontend/src/index.css`
- Tests: crear `frontend/src/views/Conversation.test.tsx`

**Interfaces:**
- Consume: `UnreadBadge`, `Conversation`.
- Produce:
  - `mentions.ts`: `mentionToken(name: string, userId: string): string`,
    `parseMentions(body: string): Segment[]` con
    `type Segment = { kind: 'text'; text: string } | { kind: 'mention'; name: string; userId: string }`,
    `mentionsUser(body: string, userId: string): boolean`,
    `mentionQuery(text: string, caret: number): { start: number; query: string } | null`.
  - `ConversationProps` suma `mentionCandidates: Member[] | null` (`null` en el 1:1).

- [ ] **Paso 1: tests que fallan (lib)**

```ts
import { describe, expect, it } from 'vitest'
import { mentionQuery, mentionToken, mentionsUser, parseMentions } from './mentions'

describe('mentions', () => {
  it('builds and parses a token', () => {
    const body = `hey ${mentionToken('Ana López', 'user-1')}, look`
    expect(body).toBe('hey @[Ana López](user-1), look')
    expect(parseMentions(body)).toEqual([
      { kind: 'text', text: 'hey ' },
      { kind: 'mention', name: 'Ana López', userId: 'user-1' },
      { kind: 'text', text: ', look' },
    ])
  })

  it('strips brackets from names so the token stays parseable', () => {
    expect(mentionToken('A [x] (y)', 'user-1')).toBe('@[A x y](user-1)')
  })

  it('leaves malformed tokens as text', () => {
    expect(parseMentions('@[Ana](') ).toEqual([{ kind: 'text', text: '@[Ana](' }])
    expect(parseMentions('mail me @ home')).toEqual([{ kind: 'text', text: 'mail me @ home' }])
  })

  it('tells whether a body mentions a user', () => {
    expect(mentionsUser('@[Ana](user-1) hi', 'user-1')).toBe(true)
    expect(mentionsUser('@[Ana](user-10) hi', 'user-1')).toBe(false)
    expect(mentionsUser('user-1', 'user-1')).toBe(false)
  })

  it('finds the @query right before the caret', () => {
    expect(mentionQuery('hi @an', 6)).toEqual({ start: 3, query: 'an' })
    expect(mentionQuery('@', 1)).toEqual({ start: 0, query: '' })
    expect(mentionQuery('mail@an', 7)).toBeNull()
    expect(mentionQuery('hi @an there', 12)).toBeNull()
  })
})
```

Run: `cd frontend && npx vitest --run src/lib/mentions.test.ts`
Esperado: FAIL.

- [ ] **Paso 2: implementar lib**

```ts
/**
 * Mentions live inside a message body as `@[Name](user-id)` (shared by every client; see
 * the fase 5 spec). The name is what the author saw; views show the current name by id.
 */

export type Segment = { kind: 'text'; text: string } | { kind: 'mention'; name: string; userId: string }

const TOKEN = /@\[([^\]\n]+)\]\(([^)\s]+)\)/g

export function mentionToken(name: string, userId: string): string {
  const clean = name.replace(/[[\]()]/g, '').replace(/\s+/g, ' ').trim()
  return `@[${clean}](${userId})`
}

export function parseMentions(body: string): Segment[] {
  const out: Segment[] = []
  let last = 0
  for (const m of body.matchAll(TOKEN)) {
    const at = m.index ?? 0
    if (at > last) out.push({ kind: 'text', text: body.slice(last, at) })
    out.push({ kind: 'mention', name: m[1], userId: m[2] })
    last = at + m[0].length
  }
  if (last < body.length) out.push({ kind: 'text', text: body.slice(last) })
  return out
}

export function mentionsUser(body: string, userId: string): boolean {
  for (const m of body.matchAll(TOKEN)) if (m[2] === userId) return true
  return false
}

/** The `@query` being typed right before `caret`, if any: `@` at the start or after
 * whitespace, followed by no whitespace. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret)
  const m = /(^|\s)@([^\s@]*)$/.exec(before)
  if (!m) return null
  return { start: before.length - m[2].length - 1, query: m[2] }
}
```

Run: `cd frontend && npx vitest --run src/lib/mentions.test.ts`
Esperado: PASS.

- [ ] **Paso 3: tests que fallan (conversación)**

`frontend/src/views/Conversation.test.tsx`:

```tsx
import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { agent, thread, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const GENERAL = 'thread-general-ws-1'
const general = { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const }
const users = [user('user-1', 'Ana'), user('user-2', 'Beto'), user('user-3', 'Bea')]

async function team() {
  const { Team } = await import('./Team')
  return (
    <div data-scroll-root>
      <Team />
    </div>
  )
}

describe('mentions in a conversation', () => {
  it('@ opens a filtered list of people and Enter inserts the token', async () => {
    const ctx = await bootWorkspace({ users, agents: [agent('agent-1', 'Bot')], threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    const box = screen.getByRole('textbox', { name: 'Message General' }) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'hi @be', selectionStart: 6 } })
    const list = screen.getByRole('listbox', { name: 'Mention someone' })
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['Beto', 'Bea'])
    expect(within(list).queryByText('Bot')).toBeNull()
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(box.value).toBe('hi @[Bea](user-3) ')
    expect(screen.queryByRole('listbox', { name: 'Mention someone' })).toBeNull()
  })

  it('Escape closes the list without sending', async () => {
    const ctx = await bootWorkspace({ users, threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    ctx.client.mutated = []
    const box = screen.getByRole('textbox', { name: 'Message General' })
    fireEvent.change(box, { target: { value: '@', selectionStart: 1 } })
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.queryByRole('listbox', { name: 'Mention someone' })).toBeNull()
    expect(ctx.client.mutated).toEqual([])
  })

  it('renders mentions with the current name, stronger for me, and plain for unknown ids', async () => {
    const ctx = await bootWorkspace(
      {
        users,
        threads: [general],
        messages: [{ id: 'm1', threadId: GENERAL, authorId: 'user-2', authorKind: 'user', body: 'ping @[Old Ana](user-1) and @[Gone](user-9)', createdAt: '2026-01-01T00:00:00Z' }],
      },
      team,
    )
    await act(async () => ctx.store.openChannel(GENERAL))
    const me = screen.getByText('@Ana')
    expect(me.className).toContain('mention')
    expect(me.className).toContain('me')
    expect(screen.getByText(/@Gone/).className ?? '').not.toContain('mention')
  })

  it('a one-to-one chat offers no @ list', async () => {
    await bootWorkspace({ users }, team, { memberId: 'user-2' })
    const box = screen.getByRole('textbox', { name: 'Message Beto' })
    fireEvent.change(box, { target: { value: '@', selectionStart: 1 } })
    expect(screen.queryByRole('listbox', { name: 'Mention someone' })).toBeNull()
  })

  it('an unread mention turns the badge into @', async () => {
    await bootWorkspace(
      {
        users,
        threads: [general],
        messages: [{ id: 'm1', threadId: GENERAL, authorId: 'user-2', authorKind: 'user', body: 'hey @[Ana](user-1)', createdAt: '2026-01-01T00:00:00Z' }],
      },
      team,
    )
    expect(screen.getByLabelText('1 unread, mentions you')).toBeTruthy()
  })
})
```

Run: `cd frontend && npx vitest --run src/views/Conversation.test.tsx`
Esperado: FAIL.

- [ ] **Paso 4: implementar**

`workspace.tsx`: en `buildUnread(...)`, reemplazar `() => false` por `mentionsUser`
(importado de `../lib/mentions`).

`Channels.tsx`, en `ChannelPanel`: `const { index, dispatch } = useWorkspace()` y pasar
`mentionCandidates={channel.participantIds.map((id) => index.membersById.get(id)).filter((m): m is Member => Boolean(m && m.kind === 'human'))}`.
En `Team.tsx`, el 1:1 pasa `mentionCandidates={null}`.

`Conversation.tsx`:

1. `ConversationProps` suma `mentionCandidates: Member[] | null`; `Conversation` lo pasa a
   `Composer`.
2. Render del cuerpo en `ChatMessage`: reemplazar `<p>{message.body}</p>` por
   `<p><MessageBody body={message.body} /></p>` con:

```tsx
function MessageBody({ body }: { body: string }) {
  const { index, currentUserId } = useDomain()
  return (
    <>
      {parseMentions(body).map((s, i) => {
        if (s.kind === 'text') return <span key={i}>{s.text}</span>
        const person = index.membersById.get(s.userId)
        if (!person || person.kind !== 'human') return <span key={i}>@{s.name}</span>
        return (
          <span key={i} className={`mention${s.userId === currentUserId ? ' me' : ''}`}>
            @{displayName(person)}
          </span>
        )
      })}
    </>
  )
}
```

3. En `Composer`, estado y teclado del selector:

```tsx
  const [picker, setPicker] = useState<{ start: number; query: string } | null>(null)
  const [cursor, setCursor] = useState(0)
  const options = useMemo(() => {
    if (!picker || !mentionCandidates) return []
    const q = picker.query.toLowerCase()
    return mentionCandidates.filter((m) => m.id !== currentUserId && displayName(m).toLowerCase().includes(q)).slice(0, 8)
  }, [picker, mentionCandidates, currentUserId])

  const pick = (m: Member) => {
    if (!picker) return
    const caretEnd = picker.start + 1 + picker.query.length
    const next = `${draft.slice(0, picker.start)}${mentionToken(displayName(m), m.id)} ${draft.slice(caretEnd)}`
    dispatch({ type: 'set-chat-draft', sessionId: draftKey, text: next })
    setPicker(null)
  }
```

`onChange` del textarea, además de despachar el draft:
`setPicker(mentionCandidates ? mentionQuery(e.target.value, e.target.selectionStart ?? e.target.value.length) : null); setCursor(0)`.

`onKeyDown`, antes de la lógica de Enter existente:

```tsx
          if (options.length > 0) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(options.length - 1, c + 1)); return }
            if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); return }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(options[cursor]); return }
          }
          if (picker && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPicker(null); return }
```

Arriba del textarea, dentro del `form`:

```tsx
      {options.length > 0 && (
        <div className="mention-list" role="listbox" aria-label="Mention someone">
          {options.map((m, i) => (
            <button
              key={m.id}
              type="button"
              role="option"
              aria-selected={i === cursor}
              className={i === cursor ? 'on' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(m) }}
            >
              {displayName(m)}
            </button>
          ))}
        </div>
      )}
```

(`currentUserId` viene de `useDomain()`; `Composer` ya es `memo` con props primitivas:
`mentionCandidates` es un array, así que `ChannelPanel` lo arma con `useMemo` sobre
`channel.participantIds` e `index` para no romper el memo.)

`index.css`:

```css
.composer {
  position: relative;
}

.mention-list {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 0;
  min-width: 200px;
  padding: 4px;
  background: var(--bg-1);
  border: 1px solid var(--line-2);
  border-radius: 8px;
  box-shadow: 0 12px 32px #0008;
  z-index: 5;
}

.mention-list button {
  display: block;
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  text-align: left;
  color: var(--text-2);
}

.mention-list button.on {
  background: var(--bg-3);
  color: var(--text);
}

.mention {
  color: var(--agent);
  font-weight: 550;
}

.mention.me {
  color: var(--brass);
  background: color-mix(in srgb, var(--brass) 14%, transparent);
  border-radius: 4px;
  padding: 0 2px;
}
```

- [ ] **Paso 5: correr todo**

Run: `cd frontend && npx tsc -b && npx vitest --run && npm run lint`
Esperado: PASS.

- [ ] **Paso 6: commit**

```bash
git add frontend
git commit -m "feat(frontend): menciones con @ en General y grupos, resaltadas y con badge (fase 5)"
```

Reconstruir, relanzar el desktop y frenar para revisión.

---

### Tarea 7: Escribiendo y mensajes en vivo

**Archivos:**
- Crear: `frontend/src/store/typing.ts`, `frontend/src/store/typing.test.ts`
- Modificar: `frontend/src/store/workspace.tsx` (`onTyping`, limpiar al llegar mensaje,
  acción `typing`, provider del store de typing)
- Modificar: `frontend/src/views/Conversation.tsx` (emitir, mostrar, auto-scroll)
- Modificar: `frontend/src/test/fakeClient.ts` (`typingCalls`)
- Modificar: `frontend/src/index.css`
- Tests: sumar a `frontend/src/views/Conversation.test.tsx`

**Interfaces:**
- Consume: `client.typing(workspaceId, threadId)`, `SubscriptionHandlers.onTyping`.
- Produce:
  - `typing.ts`: `createTypingApi(opts?: { ttlMs?: number; setTimer?: typeof setTimeout; clearTimer?: typeof clearTimeout }): TypingApi`
    con `TypingApi = { note(threadId: string, actorId: string): void; clear(threadId: string, actorId: string): void; get(threadId: string): string[]; subscribe(threadId: string, l: () => void): () => void }`;
    `TypingCtx`; `useTyping(threadIds: string[]): string[]`; `typingText(names: string[]): string | null`.
  - Acción `{ type: 'typing'; threadId: string }`.

- [ ] **Paso 1: tests que fallan (store de typing)**

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTypingApi, typingText } from './typing'

describe('typing store', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('keeps an actor for 5 s after their last frame', () => {
    const api = createTypingApi()
    api.note('t1', 'user-2')
    vi.advanceTimersByTime(4000)
    api.note('t1', 'user-2')
    vi.advanceTimersByTime(4000)
    expect(api.get('t1')).toEqual(['user-2'])
    vi.advanceTimersByTime(1001)
    expect(api.get('t1')).toEqual([])
  })

  it('clears an actor at once and notifies only that thread', () => {
    const api = createTypingApi()
    const t1 = vi.fn()
    const t2 = vi.fn()
    api.subscribe('t1', t1)
    api.subscribe('t2', t2)
    api.note('t1', 'user-2')
    api.clear('t1', 'user-2')
    expect(api.get('t1')).toEqual([])
    expect(t1).toHaveBeenCalledTimes(2)
    expect(t2).not.toHaveBeenCalled()
  })

  it('phrases one, two and many', () => {
    expect(typingText([])).toBeNull()
    expect(typingText(['Ana'])).toBe('Ana is typing…')
    expect(typingText(['Ana', 'Beto'])).toBe('Ana and Beto are typing…')
    expect(typingText(['Ana', 'Beto', 'Caro'])).toBe('Several people are typing…')
  })
})
```

(Copy en inglés como el resto de la UI; el spec lo escribe en español como ejemplo.)

Run: `cd frontend && npx vitest --run src/store/typing.test.ts`
Esperado: FAIL.

- [ ] **Paso 2: implementar `typing.ts`**

```ts
/**
 * Who is typing in which thread. Ephemeral and per device: fed by `onTyping` frames, never
 * stored. Same pattern as `composer.ts`: an imperative store with per-thread subscriptions,
 * so a frame re-renders only the conversation that shows that thread.
 */
import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react'

export const TYPING_TTL_MS = 5000
export const TYPING_THROTTLE_MS = 3000

type Listener = () => void

export type TypingApi = {
  note: (threadId: string, actorId: string) => void
  clear: (threadId: string, actorId: string) => void
  get: (threadId: string) => string[]
  subscribe: (threadId: string, listener: Listener) => () => void
}

const EMPTY: string[] = []

export function createTypingApi({ ttlMs = TYPING_TTL_MS } = {}): TypingApi {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const actors = new Map<string, string[]>()
  const listeners = new Map<string, Set<Listener>>()
  const emit = (threadId: string) => listeners.get(threadId)?.forEach((l) => l())
  const key = (threadId: string, actorId: string) => `${threadId}\u0000${actorId}`

  const clear = (threadId: string, actorId: string) => {
    const k = key(threadId, actorId)
    const timer = timers.get(k)
    if (timer) clearTimeout(timer)
    timers.delete(k)
    const current = actors.get(threadId) ?? EMPTY
    if (!current.includes(actorId)) return
    actors.set(threadId, current.filter((a) => a !== actorId))
    emit(threadId)
  }

  return {
    note(threadId, actorId) {
      const k = key(threadId, actorId)
      const old = timers.get(k)
      if (old) clearTimeout(old)
      timers.set(k, setTimeout(() => clear(threadId, actorId), ttlMs))
      const current = actors.get(threadId) ?? EMPTY
      if (current.includes(actorId)) return
      actors.set(threadId, [...current, actorId])
      emit(threadId)
    },
    clear,
    get: (threadId) => actors.get(threadId) ?? EMPTY,
    subscribe(threadId, listener) {
      let set = listeners.get(threadId)
      if (!set) listeners.set(threadId, (set = new Set()))
      set.add(listener)
      return () => {
        set!.delete(listener)
      }
    },
  }
}

export const TypingCtx = createContext<TypingApi | null>(null)

/** Actor ids typing in any of `threadIds`, in arrival order, without duplicates. */
export function useTyping(threadIds: string[]): string[] {
  const api = useContext(TypingCtx)
  const idsKey = threadIds.join('|')
  const subscribe = useCallback(
    (l: Listener) => {
      if (!api) return () => {}
      const offs = threadIds.map((id) => api.subscribe(id, l))
      return () => offs.forEach((off) => off())
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, idsKey],
  )
  const snapshotKey = useSyncExternalStore(subscribe, () => (api ? threadIds.map((id) => api.get(id).join(',')).join('|') : ''))
  return useMemo(() => [...new Set(snapshotKey.split(/[|,]/).filter(Boolean))], [snapshotKey])
}

export function typingText(names: string[]): string | null {
  if (names.length === 0) return null
  if (names.length === 1) return `${names[0]} is typing…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`
  return 'Several people are typing…'
}
```

Run: `cd frontend && npx vitest --run src/store/typing.test.ts`
Esperado: PASS.

- [ ] **Paso 3: tests que fallan (conversación)**

`fakeClient.ts`: `typingCalls: string[] = []` y
`typing(_workspaceId: string, threadId: string) { this.typingCalls.push(threadId) }`.

Sumar a `Conversation.test.tsx`:

```tsx
describe('typing and live messages', () => {
  afterEach(() => vi.useRealTimers())

  it('emits typing at most once every 3 s per thread', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const ctx = await bootWorkspace({ users, threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    const box = screen.getByRole('textbox', { name: 'Message General' })
    fireEvent.change(box, { target: { value: 'a' } })
    fireEvent.change(box, { target: { value: 'ab' } })
    expect(ctx.client.typingCalls).toEqual([GENERAL])
    await act(async () => vi.advanceTimersByTime(3001))
    fireEvent.change(box, { target: { value: 'abc' } })
    expect(ctx.client.typingCalls).toEqual([GENERAL, GENERAL])
  })

  it('does not emit typing in a one-to-one chat that has no thread yet', async () => {
    const ctx = await bootWorkspace({ users }, team, { memberId: 'user-2' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Message Beto' }), { target: { value: 'a' } })
    expect(ctx.client.typingCalls).toEqual([])
  })

  it('shows who is typing, never me, and hides it after 5 s or when their message arrives', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const ctx = await bootWorkspace({ users, threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    await act(async () => {
      ctx.client.handlers!.onTyping(GENERAL, 'user-1')
      ctx.client.handlers!.onTyping(GENERAL, 'user-2')
    })
    expect(screen.getByText('Beto is typing…')).toBeTruthy()
    await act(async () => vi.advanceTimersByTime(5001))
    expect(screen.queryByText('Beto is typing…')).toBeNull()

    await act(async () => ctx.client.handlers!.onTyping(GENERAL, 'user-2'))
    await act(async () =>
      ctx.client.handlers!.onOps([{ id: 'op-m', op: 'message.create', entityType: 'message', entityId: 'm9', actorId: 'user-2', actorKind: 'user', clientId: 'other', payload: { threadId: GENERAL, body: 'done' }, seq: 9, createdAt: '2026-01-01T00:00:09Z' } as never]),
    )
    expect(screen.queryByText('Beto is typing…')).toBeNull()
  })
})
```

(Para el eco de mensaje, copiar la forma exacta de op que usan otros tests con
`serverOp('message.create', 'm9', { threadId: GENERAL, body: 'done' }, 9)` de
`test/builders` y fijarle `actorId: 'user-2'`; si `serverOp` no deja elegir actor, usar
`{ ...serverOp(...), actorId: 'user-2' }`.)

El auto-scroll no se prueba en jsdom (no hay layout); se verifica en el desktop.

Run: `cd frontend && npx vitest --run src/views/Conversation.test.tsx`
Esperado: FAIL en los tres nuevos.

- [ ] **Paso 4: implementar store**

En `workspace.tsx`:

1. `const [typingApi] = useState(() => createTypingApi())` junto a `composerApi`, y
   envolver el árbol del provider con `<TypingCtx.Provider value={typingApi}>` al lado de
   `ComposerCtx.Provider`.
2. `onTyping: (threadId, actorId) => typingApi.note(threadId, actorId)`, y en `onOps`,
   antes de `setEntities`:
   `for (const op of ops) if (op.op === 'message.create') typingApi.clear((op.payload as { threadId: string }).threadId, op.actorId)`.
3. `Action` suma `| { type: 'typing'; threadId: string }` y, con
   `const lastTypingRef = useRef(new Map<string, number>())`:

```ts
      case 'typing': {
        const workspaceId = workspaceIdRef.current
        if (!workspaceId) return
        const now = Date.now()
        if (now - (lastTypingRef.current.get(action.threadId) ?? 0) < TYPING_THROTTLE_MS) return
        lastTypingRef.current.set(action.threadId, now)
        client.typing(workspaceId, action.threadId)
        return
      }
```

(Con `vi.useFakeTimers()`, `Date.now()` avanza con `advanceTimersByTime`.)

- [ ] **Paso 5: implementar conversación**

En `Conversation.tsx`:

1. `Composer` recibe `typingThreadId: string | undefined` (`Conversation` pasa
   `threadIds[0]`; en el 1:1 sin hilo, `threadIds` está vacío). En `onChange`, si hay
   texto y `typingThreadId`, `dispatch({ type: 'typing', threadId: typingThreadId })`.
2. Indicador, debajo de la lista y arriba del composer:

```tsx
function TypingLine({ threadIds }: { threadIds: string[] }) {
  const { index, currentUserId } = useDomain()
  const names = useTyping(threadIds)
    .filter((id) => id !== currentUserId)
    .map((id) => index.membersById.get(id))
    .filter((m): m is Member => Boolean(m && m.kind === 'human'))
    .map((m) => displayName(m))
  const text = typingText(names)
  return (
    <div className="typing-line" aria-live="polite">
      {text}
    </div>
  )
}
```

   (La línea siempre ocupa su alto, vacía o no, para que el composer no salte.)
3. Auto-scroll y "New messages":

```tsx
  const listRef = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState(false)
  const atBottomRef = useRef(true)
  useEffect(() => {
    const scroller = listRef.current?.closest<HTMLElement>('[data-scroll-root]')
    if (!scroller) return
    const onScroll = () => {
      atBottomRef.current = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 48
      if (atBottomRef.current) setPending(false)
    }
    onScroll()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [])
  const count = messages.length
  const prevCount = useRef(count)
  useEffect(() => {
    const scroller = listRef.current?.closest<HTMLElement>('[data-scroll-root]')
    const grew = count > prevCount.current
    prevCount.current = count
    if (!scroller || !grew) return
    if (atBottomRef.current) scroller.scrollTop = scroller.scrollHeight
    else setPending(true)
  }, [count])
  const jump = () => {
    const scroller = listRef.current?.closest<HTMLElement>('[data-scroll-root]')
    if (scroller) scroller.scrollTop = scroller.scrollHeight
    setPending(false)
  }
```

   `listRef` va en el `div.direct-thread`. Debajo de la lista:
   `{pending && <button className="btn new-messages" type="button" onClick={jump}>New messages ↓</button>}`.
   Al abrir una conversación (cambia `threadIds`), bajar al final una vez:
   `useEffect(() => { const s = ...; if (s) s.scrollTop = s.scrollHeight }, [idsKey])`.

`index.css`:

```css
.typing-line {
  min-height: 18px;
  color: var(--text-3);
  font-size: 12px;
  margin: 4px 0;
}

.new-messages {
  position: sticky;
  bottom: 8px;
  display: block;
  margin: 0 auto 8px;
}
```

- [ ] **Paso 6: correr todo**

Run: `cd frontend && npx tsc -b && npx vitest --run && npm run lint`
Esperado: PASS, incluidos los tests de render de 7.x (typing no debe re-renderizar
Sidebar ni Overview: vive en `TypingCtx`, no en `DomainContext`).

- [ ] **Paso 7: commit**

```bash
git add frontend
git commit -m "feat(frontend): indicador de escritura y auto-scroll de mensajes nuevos (fase 5)"
```

Reconstruir, relanzar el desktop y frenar para revisión.

---

### Tarea 8: Cierre

**Archivos:**
- Modificar: `docs/ROADMAP.md`
- Modificar: `docs/PENDIENTES.md`

- [ ] **Paso 1: verificación completa**

Run:
```bash
cd server && set -a && source ../.env && set +a && go test ./...
cd ../desktop && go test ./...
cd ../frontend && npx tsc -b && npx vitest --run && npm run lint
```
Esperado: todo PASS.

- [ ] **Paso 2: verificación manual (usuario)**

Con dos cuentas en el workspace y dos sesiones del desktop: escribir en General y ver
"is typing…" del otro lado; recibir un mensaje con la otra conversación abierta y ver el
badge; mencionar y ver `@`; crear un grupo, sumar a la otra persona y ver que el grupo le
aparece con historial; sacarla (owner), renombrar, salir.

- [ ] **Paso 3: docs**

`docs/ROADMAP.md`: fila de fase 5 pasa a
`| 5 | Colaboración en vivo (General, grupos, no leídos, menciones, typing) | ✅ Hecha | \`fase-5-colaboracion\`, ver \`docs/superpowers/specs/2026-09-28-colaboracion-en-vivo-design.md\` |`
y la sección "### Fase 5 — Colaboración en vivo" suma una línea con lo hecho y lo que quedó
afuera (notificaciones del sistema, `@todos`, grupos abiertos, transferir o borrar grupos).

`docs/PENDIENTES.md`: sumar esos cuatro pendientes en "Para próximas fases".

- [ ] **Paso 4: commit**

```bash
git add docs
git commit -m "docs: cerrar la fase 5 en el roadmap"
```

Relanzar el desktop y frenar. Cerrar la rama solo cuando el usuario lo pida
(`superpowers:finishing-a-development-branch`: merge a `main` y push, sin PR).

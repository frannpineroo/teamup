# Administración de proyectos y grupos (fase 10b) — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** cambiar roles, sacar gente, salir y borrar proyectos; transferir y borrar grupos sin
que nadie pueda ascenderse a owner; dejar de exponer la org personal; y que los clientes
abiertos se enteren de cada cambio.

**Architecture:** membresías y borrado de proyecto por REST; el hub manda `resync` a quienes
siguen y `revoked` (y cierra) a quienes pierden el acceso. Grupos por ops nuevas
(`thread.transfer`, `thread.delete`) y una regla de traspaso de owner compartida por
`thread.participant.remove` y por "sacar del proyecto". El server completa en el payload los
datos que los clientes no pueden deducir (`newOwnerId`, `deleted`, `participantIds`).

**Tech Stack:** Go 1.27 (chi, pgx, coder/websocket), Wails v3, React 19, Vitest.

**Spec:** [`docs/superpowers/specs/2026-10-02-administracion-design.md`](../specs/2026-10-02-administracion-design.md)

## Global Constraints

- Rama `fase-10b-administracion`. Un commit local por tarea. No push, no merge.
- Sin migración nueva: las cascadas ya existen.
- `store.Store`/`store.Tx` cambian en memstore y pgstore a la vez; ambos pasan `storetest`.
- Reglas de proyecto: inexistente `404`; no miembro `403`; sin permiso `403`; último owner
  `409` con mensaje `a project needs an owner` (rol) o `transfer ownership first` (salir/sacar).
- UI en inglés, "project", nunca "workspace"/"organization". Docs en español, comentarios en
  inglés.
- Métodos exportados de `bridge.Bridge` = `TestMethodSetMatchesBridgeApi` = `shell.Methods`.
- Lint del frontend: `npm run lint` (oxlint). Tests con `fireEvent` (no hay `user-event`).

## Review Focus

- **Un participante intenta ascenderse a owner** con `thread.participant.add` y `role:"owner"`
  o re-agregándose: sigue `watcher`. Test en la tarea 2.
- **El owner de un grupo sale**: el grupo no queda sin owner (o se borra si queda vacío), y
  los demás clientes ven el nuevo owner. Tests en las tareas 2 y 5.
- **Un miembro borrado del grupo, sin estar en el hilo, recibe `thread.delete`** (el hilo ya
  no existe al filtrar). Test en la tarea 2.
- **Te sacan del proyecto con la app abierta**: vuelve a Inicio con el aviso; el desktop no
  queda reintentando. Tests en las tareas 3, 4 y 5.
- **Doble clic en Remove / Leave / Delete**: una sola llamada. Test en la tarea 6.

---

### Task 1: specs y store

**Files:**
- Modify: `docs/superpowers/specs/2026-10-02-administracion-design.md`, `shared/api.md`, `shared/entities.md`
- Modify: `server/internal/store/store.go`, `server/internal/store/memstore/memstore.go`, `server/internal/store/memstore/tx.go`, `server/internal/store/pgstore/pgstore.go`, `server/internal/store/pgstore/tx.go`
- Test: `server/internal/store/storetest/storetest.go`

**Interfaces:**
- Produces (`store.Store`): `DeleteWorkspace(ctx, id string) error` (ErrNotFound si no existe).
- Produces (`store.Tx`):
  ```go
  // ListThreadParticipants returns a thread's participants, oldest first (created_at, then actor id).
  ListThreadParticipants(ctx context.Context, threadID string) ([]domain.ThreadParticipant, error)
  // GroupThreadsWithParticipant returns ids of this workspace's groups (chat threads with a
  // title) that actorID is in, sorted by id.
  GroupThreadsWithParticipant(ctx context.Context, actorID string) ([]string, error)
  // DeleteThread removes a thread and everything hanging from it.
  DeleteThread(ctx context.Context, threadID string) error
  // RemoveWorkspaceMember deletes userID's membership in this workspace and, when they have
  // no other workspace in its org, their org membership. Call it last in a transaction:
  // memstore cannot roll it back.
  RemoveWorkspaceMember(ctx context.Context, userID string) error
  ```

- [ ] **Step 1: ajustes de la spec de la fase**

En `docs/superpowers/specs/2026-10-02-administracion-design.md`:

1. `thread.transfer`: borrar la línea del evento `thread.transferred` y poner en su lugar
   "Sin evento en Activity: el nombre de un grupo privado no puede llegar a quien no está en
   él." En "Cambios en las specs normativas" borrar "el evento `thread.transferred`".
2. `thread.delete`: agregar "El server completa el payload con `participantIds` (los
   participantes al momento de borrar). Ese op se entrega solo a esas personas: el hilo ya no
   existe y el filtro de visibilidad no podría decidir."
3. `thread.participant.remove`: agregar "El server completa el payload con `newOwnerId`
   cuando traspasa el owner y `deleted: true` cuando el grupo queda vacío y se borra, para
   que los clientes apliquen lo mismo."
4. "Aviso a los clientes": reemplazar `Disconnect` por
   "`Revoke(workspaceID, userID)` (todos si `userID` está vacío): manda
   `{ "type": "revoked" }` a esas conexiones y las cierra. El desktop deja de reconectar ese
   proyecto y avisa al frontend (status con `revoked: true`), que vuelve a Inicio con el
   aviso." y en la frase siguiente cambiar `Disconnect` por `Revoke`.
5. "Desktop": agregar "`syncsvc` reconoce `{ "type": "revoked" }`: emite
   `{ status: "error", detail: "access revoked", revoked: true }` y no reconecta.
   `RemoveMember` de uno mismo y `DeleteWorkspace` dejan de sincronizar ese proyecto antes de
   llamar al server."

- [ ] **Step 2: specs normativas**

`shared/api.md`:
- en `## Projects`, después de `GET /v1/workspaces/{id}/members`, agregar
  `PATCH /v1/workspaces/{id}/members/{userId}`, `DELETE /v1/workspaces/{id}/members/{userId}`
  y `DELETE /v1/workspaces/{id}` con el texto de la spec de la fase (permisos, último owner,
  efectos, respuestas);
- en `### GET /v1/orgs/{orgId}/members` cambiar "Requires org membership." por "Requires
  `owner` or `admin` of the org."; en la sección de agents: "List and create require `owner`
  or `admin`.";
- en la tabla de ops: `thread.participant.add` queda con payload `actorId`, `actorKind`
  (sin `role`); agregar filas `thread.transfer | thread | actorId` y
  `thread.delete | thread | none (the server adds participantIds)`; en las reglas de
  membresía de hilos agregar las de la spec (add siempre `watcher` e idempotente; transfer y
  delete solo owner y solo grupos; traspaso al más antiguo; `newOwnerId`/`deleted`);
- en `## WebSocket channel` agregar los frames de servidor `{ "type": "resync" }` ("membership
  changed: refetch the snapshot") y `{ "type": "revoked" }` ("access to this workspace
  ended; the server closes the socket");
- en el contrato del cliente agregar `updateMember`, `removeMember`, `deleteWorkspace` y, en
  `SubscriptionHandlers` si está descrito, `onRevoked`.

`shared/entities.md`, en `### thread_participants`, agregar: "A group with participants always
has an owner: when the only owner leaves or is removed, the oldest remaining participant
becomes owner; when nobody is left, the group is deleted."

- [ ] **Step 3: tests del store (fallan)**

En `storetest.go`, registrar en `Run`:

```go
	t.Run("membership and deletion", func(t *testing.T) { testMembershipAndDeletion(t, open(t)) })
```

y agregar:

```go
func testMembershipAndDeletion(t *testing.T, s store.Store) {
	for _, id := range []string{"u1", "u2", "u3"} {
		mkUser(t, s, id)
	}
	n := now()
	org := &domain.Organization{ID: "o1", Name: "O", Slug: "o", LicenseKind: domain.LicenseStandard, CreatedAt: n, UpdatedAt: n}
	must(t, s.CreateProject(ctx, store.NewProject{Org: org, OwnerID: "u1", At: n,
		Workspace: domain.Workspace{ID: "w1", OrgID: "o1", Name: "A", DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}}))
	must(t, s.CreateProject(ctx, store.NewProject{OwnerID: "u1", At: n,
		Workspace: domain.Workspace{ID: "w2", OrgID: "o1", Name: "B", DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}}))
	for _, m := range []struct{ ws, user string }{{"w1", "u2"}, {"w2", "u2"}, {"w1", "u3"}} {
		must(t, s.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: "o1", UserID: m.user, Role: domain.RoleMember, CreatedAt: n}))
		must(t, s.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: m.ws, UserID: m.user, Role: domain.RoleMember, CreatedAt: n}))
	}
	title := "Team"
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		must(t, tx.PutThread(ctx, &domain.Thread{ID: "g1", WorkspaceID: "w1", Kind: domain.ThreadChat, Title: &title,
			Visibility: domain.VisibilityPrivate, CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}))
		must(t, tx.PutThread(ctx, &domain.Thread{ID: "dm", WorkspaceID: "w1", Kind: domain.ThreadChat,
			Visibility: domain.VisibilityPrivate, CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}))
		for i, id := range []string{"u2", "u1", "u3"} {
			role := domain.ThreadRoleWatcher
			if id == "u1" {
				role = domain.ThreadRoleOwner
			}
			must(t, tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{ThreadID: "g1", ActorID: id, ActorKind: domain.ActorUser,
				Role: role, CreatedAt: n.Add(time.Duration(i) * time.Second)}))
		}
		must(t, tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{ThreadID: "dm", ActorID: "u2", ActorKind: domain.ActorUser,
			Role: domain.ThreadRoleOwner, CreatedAt: n}))
		must(t, tx.PutMessage(ctx, &domain.Message{ID: "m1", ThreadID: "g1", AuthorID: "u1", AuthorKind: domain.ActorUser,
			Body: "hi", CreatedAt: n, UpdatedAt: n}))

		parts, err := tx.ListThreadParticipants(ctx, "g1")
		must(t, err)
		if len(parts) != 3 || parts[0].ActorID != "u2" || parts[1].ActorID != "u1" || parts[2].ActorID != "u3" {
			t.Fatalf("ListThreadParticipants = %+v", parts)
		}
		groups, err := tx.GroupThreadsWithParticipant(ctx, "u2")
		must(t, err)
		if len(groups) != 1 || groups[0] != "g1" {
			t.Fatalf("GroupThreadsWithParticipant = %v (a one-to-one chat is not a group)", groups)
		}
		must(t, tx.DeleteThread(ctx, "g1"))
		if _, err := tx.GetThread(ctx, "g1"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("thread after delete: %v", err)
		}
		if _, err := tx.GetMessage(ctx, "m1"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("message after delete: %v", err)
		}
		parts, err = tx.ListThreadParticipants(ctx, "g1")
		must(t, err)
		if len(parts) != 0 {
			t.Fatalf("participants after delete = %+v", parts)
		}
		// u2 is still in w2: the org membership stays.
		return tx.RemoveWorkspaceMember(ctx, "u2")
	}))
	if _, err := s.GetWorkspaceMembership(ctx, "w1", "u2"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("workspace membership after remove: %v", err)
	}
	if _, err := s.GetOrgMembership(ctx, "o1", "u2"); err != nil {
		t.Fatalf("org membership with another project left: %v", err)
	}
	// u3 has no other project in o1: the org membership goes too.
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error { return tx.RemoveWorkspaceMember(ctx, "u3") }))
	if _, err := s.GetOrgMembership(ctx, "o1", "u3"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("org membership after last project: %v", err)
	}

	must(t, s.DeleteWorkspace(ctx, "w1"))
	if _, err := s.GetWorkspace(ctx, "w1"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("workspace after delete: %v", err)
	}
	if _, err := s.GetWorkspaceMembership(ctx, "w1", "u1"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("membership after delete: %v", err)
	}
	if list, err := s.ListWorkspacesForUser(ctx, "u1"); err != nil || len(list) != 1 || list[0].ID != "w2" {
		t.Fatalf("workspaces after delete = %+v, %v", list, err)
	}
	wantErr(t, s.DeleteWorkspace(ctx, "w1"), store.ErrNotFound)
}
```

(Agregar `errors` a los imports si falta. Si `domain.Message` tiene otros campos obligatorios
en pgstore, completarlos como en `testApply`.)

Run: `cd server && go test ./internal/store/...` — Expected: FAIL de compilación.

- [ ] **Step 4: interfaz y memstore**

`store.go`: agregar los métodos de Interfaces (en `Store`, bloque workspaces:
`DeleteWorkspace`; en `Tx`, bloque threads: los tres de hilos; nuevo bloque
`// --- membership ---` con `RemoveWorkspaceMember`).

`memstore/memstore.go`:

```go
func (s *Store) DeleteWorkspace(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.workspaces[id]; !ok {
		return fmt.Errorf("delete workspace %q: %w", id, store.ErrNotFound)
	}
	delete(s.workspaces, id)
	delete(s.wsMembers, id)
	delete(s.data, id)
	for invID, inv := range s.invitations {
		if inv.WorkspaceID == id {
			delete(s.invitations, invID)
		}
	}
	return nil
}
```

`memstore/tx.go`:

```go
func (t *memTx) ListThreadParticipants(_ context.Context, threadID string) ([]domain.ThreadParticipant, error) {
	out := []domain.ThreadParticipant{}
	for _, p := range t.d.participants[threadID] {
		out = append(out, *clone(p))
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.Before(out[j].CreatedAt) || (out[i].CreatedAt.Equal(out[j].CreatedAt) && out[i].ActorID < out[j].ActorID)
	})
	return out, nil
}

func (t *memTx) GroupThreadsWithParticipant(_ context.Context, actorID string) ([]string, error) {
	var out []string
	for id, th := range t.d.threads {
		if th.Kind != domain.ThreadChat || th.Title == nil {
			continue
		}
		if _, ok := t.d.participants[id][actorID]; ok {
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out, nil
}

func (t *memTx) DeleteThread(_ context.Context, threadID string) error {
	delete(t.d.threads, threadID)
	delete(t.d.participants, threadID)
	delete(t.d.contexts, threadID)
	delete(t.d.chatConfigs, threadID)
	delete(t.d.threadReads, threadID)
	for id, m := range t.d.messages {
		if m.ThreadID == threadID {
			delete(t.d.messages, id)
		}
	}
	for i, e := range t.d.events {
		if e.ThreadID != nil && *e.ThreadID == threadID {
			c := *e
			c.ThreadID = nil
			t.d.events[i] = &c
		}
	}
	for id, r := range t.d.agentRuns {
		if r.ThreadID != nil && *r.ThreadID == threadID {
			c := *r
			c.ThreadID = nil
			t.d.agentRuns[id] = &c
		}
	}
	return nil
}

// RemoveWorkspaceMember writes the store-level membership maps directly (Apply holds the
// lock); it is not staged, so callers run it last.
func (t *memTx) RemoveWorkspaceMember(_ context.Context, userID string) error {
	s := t.store
	if inner, ok := s.wsMembers[t.workspaceID]; ok {
		delete(inner, userID)
	}
	orgID := s.workspaces[t.workspaceID].OrgID
	for wsID, ws := range s.workspaces {
		if ws.OrgID != orgID {
			continue
		}
		if _, ok := s.wsMembers[wsID][userID]; ok {
			return nil
		}
	}
	if inner, ok := s.orgMembers[orgID]; ok {
		delete(inner, userID)
	}
	return nil
}
```

Ajustar a los tipos reales: si `Event.ThreadID` o `AgentRun.ThreadID` no son `*string`,
usar el campo que corresponda (ver `domain/entities.go`); si `t.d.events` es `[]domain.Event`
en vez de punteros, mismo patrón por valor. Los maps de la copia de `Apply` son copias de un
nivel: borrar entradas de `t.d.*` es seguro.

- [ ] **Step 5: pgstore**

`pgstore.go`:

```go
func (s *Store) DeleteWorkspace(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `delete from workspaces where id = $1`, id)
	return affected(tag, err, "delete workspace %q", id)
}
```

`pgstore/tx.go` (usar `participantCols`/scanner existentes si los hay; si no, estas
columnas):

```go
func (t *pgTx) ListThreadParticipants(ctx context.Context, threadID string) ([]domain.ThreadParticipant, error) {
	rows, err := t.tx.Query(ctx, `select p.thread_id, p.actor_id, p.actor_kind, p.role, p.created_at
		from thread_participants p join threads th on th.id = p.thread_id
		where p.thread_id = $1 and th.workspace_id = $2
		order by p.created_at, p.actor_id`, threadID, t.workspaceID)
	if err != nil {
		return nil, wrap(err, "list participants %q", threadID)
	}
	out, err := collect(rows, func(r scanner) (*domain.ThreadParticipant, error) {
		var p domain.ThreadParticipant
		err := r.Scan(&p.ThreadID, &p.ActorID, &p.ActorKind, &p.Role, &p.CreatedAt)
		return &p, err
	})
	if out == nil {
		out = []domain.ThreadParticipant{}
	}
	return out, wrap(err, "list participants %q", threadID)
}

func (t *pgTx) GroupThreadsWithParticipant(ctx context.Context, actorID string) ([]string, error) {
	rows, err := t.tx.Query(ctx, `select th.id from threads th
		join thread_participants p on p.thread_id = th.id and p.actor_id = $2
		where th.workspace_id = $1 and th.kind = 'chat' and th.title is not null
		order by th.id`, t.workspaceID, actorID)
	if err != nil {
		return nil, wrap(err, "groups of %q", actorID)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, wrap(err, "groups of %q", actorID)
		}
		out = append(out, id)
	}
	return out, wrap(rows.Err(), "groups of %q", actorID)
}

func (t *pgTx) DeleteThread(ctx context.Context, threadID string) error {
	_, err := t.write(ctx, `delete from threads where id = $1 and workspace_id = $2`, threadID, t.workspaceID)
	return wrap(err, "delete thread %q", threadID)
}

func (t *pgTx) RemoveWorkspaceMember(ctx context.Context, userID string) error {
	if _, err := t.tx.Exec(ctx, `delete from workspace_memberships where workspace_id = $1 and user_id = $2`,
		t.workspaceID, userID); err != nil {
		return wrap(err, "remove member %q", userID)
	}
	_, err := t.tx.Exec(ctx, `delete from org_memberships om
		using workspaces w
		where w.id = $1 and om.org_id = w.org_id and om.user_id = $2
		  and not exists (select 1 from workspace_memberships m join workspaces w2 on w2.id = m.workspace_id
		                  where w2.org_id = w.org_id and m.user_id = $2)`, t.workspaceID, userID)
	return wrap(err, "remove org member %q", userID)
}
```

`t.write` es el helper que usa `DeleteThreadParticipant`; si su firma es distinta, usar
`t.tx.Exec` como en el resto.

- [ ] **Step 6: correr**

Run: `cd server && go vet ./... && go test ./... && set -a && source ../.env && set +a && TEAMUP_TEST_DB_URL="$TEAMUP_DB_URL" go test ./internal/store/...`
Expected: PASS.

- [ ] **Step 7: commit**

```bash
git add docs/superpowers/specs shared server/internal/store
git commit -m "feat(server): store para sacar miembros, borrar hilos y proyectos (fase 10b)"
```

---

### Task 2: ops de grupos

**Files:**
- Modify: `server/internal/domain/op.go`, `server/internal/ops/apply.go`, `server/internal/ops/thread.go`, `server/internal/ops/visible.go`
- Create: `server/internal/ops/members.go`
- Test: `server/internal/ops/thread_test.go`, `server/internal/ops/members_test.go`

**Interfaces:**
- Consumes: Tx de la tarea 1.
- Produces (Go): `domain.OpThreadTransfer = "thread.transfer"`, `domain.OpThreadDelete =
  "thread.delete"` (entity `thread`);
  `func RemoveMember(ctx context.Context, st store.Store, workspaceID, actorID, userID string) ([]domain.Op, error)`
  (ops `thread.participant.remove` aplicadas, una por grupo, con `actorId` del admin).
- Produces (payloads del server): `thread.participant.remove` →
  `{ actorId, newOwnerId?, deleted? }`; `thread.delete` → `{ participantIds: [...] }`.

- [ ] **Step 1: tests (fallan)**

Ver cómo arma `thread_test.go` sus fixtures (store en memoria + `ApplyBatch` con un helper
para un op). Agregar, con ese mismo helper (aquí `apply(t, st, actor, op)` devuelve
`[]domain.Op, error` y `group(t, st, owner, members...)` crea un grupo; si no existen,
definirlos arriba del archivo con `ApplyBatch`):

```go
func TestParticipantAddCannotGrantOwner(t *testing.T) {
	st := newStore(t)
	g := group(t, st, "u1", "u2")
	// u2 tries to make u3 and then itself owner.
	mustApply(t, st, "u2", op("thread.participant.add", g, `{"actorId":"u3","actorKind":"user","role":"owner"}`))
	mustApply(t, st, "u2", op("thread.participant.add", g, `{"actorId":"u2","actorKind":"user","role":"owner"}`))
	if r := role(t, st, g, "u3"); r != domain.ThreadRoleWatcher {
		t.Fatalf("u3 role = %s", r)
	}
	if r := role(t, st, g, "u2"); r != domain.ThreadRoleWatcher {
		t.Fatalf("u2 role = %s", r)
	}
	// Re-adding the owner does not demote them.
	mustApply(t, st, "u2", op("thread.participant.add", g, `{"actorId":"u1","actorKind":"user"}`))
	if r := role(t, st, g, "u1"); r != domain.ThreadRoleOwner {
		t.Fatalf("owner demoted to %s", r)
	}
}

func TestTransfer(t *testing.T) {
	st := newStore(t)
	g := group(t, st, "u1", "u2")
	if _, err := tryApply(st, "u2", op("thread.transfer", g, `{"actorId":"u2"}`)); !errors.Is(err, ErrForbidden) {
		t.Fatalf("non-owner transfer: %v", err)
	}
	if _, err := tryApply(st, "u1", op("thread.transfer", g, `{"actorId":"u3"}`)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("transfer to non-participant: %v", err)
	}
	if _, err := tryApply(st, "u1", op("thread.transfer", g, `{"actorId":"u1"}`)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("transfer to self: %v", err)
	}
	if _, err := tryApply(st, "u1", op("thread.transfer", domain.GeneralThreadID(wsID), `{"actorId":"u2"}`)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("transfer General: %v", err)
	}
	mustApply(t, st, "u1", op("thread.transfer", g, `{"actorId":"u2"}`))
	if role(t, st, g, "u2") != domain.ThreadRoleOwner || role(t, st, g, "u1") != domain.ThreadRoleWatcher {
		t.Fatal("roles not swapped")
	}
}

func TestDeleteGroup(t *testing.T) {
	st := newStore(t)
	g := group(t, st, "u1", "u2")
	if _, err := tryApply(st, "u2", op("thread.delete", g, `{}`)); !errors.Is(err, ErrForbidden) {
		t.Fatalf("non-owner delete: %v", err)
	}
	if _, err := tryApply(st, "u1", op("thread.delete", domain.GeneralThreadID(wsID), `{}`)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("delete General: %v", err)
	}
	applied := mustApply(t, st, "u1", op("thread.delete", g, `{}`))
	var p struct {
		ParticipantIDs []string `json:"participantIds"`
	}
	_ = json.Unmarshal(applied[0].Payload, &p)
	if !slices.Equal(p.ParticipantIDs, []string{"u1", "u2"}) {
		t.Fatalf("participantIds = %v", p.ParticipantIDs)
	}
	// The thread is gone, yet its former participants still receive the op; others do not.
	if vis, _ := VisibleOps(ctx, st, wsID, "u2", applied); len(vis) != 1 {
		t.Fatalf("u2 sees %d ops", len(vis))
	}
	if vis, _ := VisibleOps(ctx, st, wsID, "u3", applied); len(vis) != 0 {
		t.Fatalf("u3 sees %d ops", len(vis))
	}
}

func TestOwnerLeavingHandsOverOrDeletes(t *testing.T) {
	st := newStore(t)
	g := group(t, st, "u1", "u2", "u3") // participants join in this order
	applied := mustApply(t, st, "u1", op("thread.participant.remove", g, `{"actorId":"u1"}`))
	var p struct {
		NewOwnerID string `json:"newOwnerId"`
		Deleted    bool   `json:"deleted"`
	}
	_ = json.Unmarshal(applied[0].Payload, &p)
	if p.NewOwnerID != "u2" || p.Deleted || role(t, st, g, "u2") != domain.ThreadRoleOwner {
		t.Fatalf("hand-over: payload %+v", p)
	}
	mustApply(t, st, "u3", op("thread.participant.remove", g, `{"actorId":"u3"}`))
	applied = mustApply(t, st, "u2", op("thread.participant.remove", g, `{"actorId":"u2"}`))
	p = struct {
		NewOwnerID string `json:"newOwnerId"`
		Deleted    bool   `json:"deleted"`
	}{}
	_ = json.Unmarshal(applied[0].Payload, &p)
	if !p.Deleted || threadExists(t, st, g) {
		t.Fatalf("last one out: payload %+v", p)
	}
}
```

`members_test.go`:

```go
func TestRemoveMemberLeavesGroupsWithHandOver(t *testing.T) {
	st := newStore(t)
	g1 := group(t, st, "u2", "u1") // u2 owns g1
	g2 := group(t, st, "u1", "u2") // u1 owns g2
	applied, err := RemoveMember(ctx, st, wsID, "u1", "u2")
	if err != nil {
		t.Fatal(err)
	}
	if len(applied) != 2 {
		t.Fatalf("ops = %d, want one per group", len(applied))
	}
	for _, op := range applied {
		if op.Op != domain.OpThreadParticipantRemove || op.ActorID != "u1" || op.Seq == 0 {
			t.Fatalf("op = %+v", op)
		}
	}
	if role(t, st, g1, "u1") != domain.ThreadRoleOwner {
		t.Fatal("g1 lost its owner")
	}
	if inGroup(t, st, g2, "u2") {
		t.Fatal("u2 still in g2")
	}
	if _, err := st.GetWorkspaceMembership(ctx, wsID, "u2"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("membership: %v", err)
	}
}
```

Helpers que estos tests necesitan y no existan (`newStore`, `group`, `op`, `mustApply`,
`tryApply`, `role`, `inGroup`, `threadExists`, `wsID`): definirlos en un
`helpers_test.go` del paquete, con memstore + `testfixture.Load` + usuarios `u1..u3`
miembros del workspace del fixture, y `group` creando el hilo con `thread.create`
(`kind: chat`, `title`, `visibility: private`, `participantIds`) como lo hace el frontend;
`role`/`inGroup`/`threadExists` leen con `st.Apply` + `tx.GetThreadParticipant`/`GetThread`.
`group` agrega los participantes en el orden dado con un segundo de diferencia en
`created_at` si `thread.create` no lo garantiza (si todos quedan con la misma hora, el
desempate por id da el mismo orden con `u1 < u2 < u3`).

Run: `cd server && go test ./internal/ops` — Expected: FAIL.

- [ ] **Step 2: implementación**

`domain/op.go`: constantes `OpThreadTransfer` y `OpThreadDelete`, agregarlas a la lista de
válidas y al caso `thread` de `EntityType`.

`ops/thread.go`:

```go
type threadTransferPayload struct {
	ActorID string `json:"actorId"`
}

// requireGroupOwner is requireGroup plus the owner role in that group.
func requireGroupOwner(ctx context.Context, tx store.Tx, threadID, userID string) (*domain.Thread, error) {
	th, err := requireGroup(ctx, tx, threadID, userID)
	if err != nil {
		return nil, err
	}
	self, err := tx.GetThreadParticipant(ctx, threadID, userID)
	if err != nil && !notFound(err) {
		return nil, err
	}
	if self == nil || self.Role != domain.ThreadRoleOwner {
		return nil, fmt.Errorf("%w: only the group owner can do this", ErrForbidden)
	}
	return th, nil
}

func applyThreadTransfer(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if _, err := requireGroupOwner(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	var p threadTransferPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.ActorID == "" || p.ActorID == op.ActorID {
		return fmt.Errorf("%w: transfer to another participant", ErrInvalid)
	}
	target, err := tx.GetThreadParticipant(ctx, op.EntityID, p.ActorID)
	if notFound(err) {
		return fmt.Errorf("%w: %s is not in this group", ErrInvalid, p.ActorID)
	} else if err != nil {
		return err
	}
	self, err := tx.GetThreadParticipant(ctx, op.EntityID, op.ActorID)
	if err != nil {
		return err
	}
	target.Role, self.Role = domain.ThreadRoleOwner, domain.ThreadRoleWatcher
	if err := tx.PutThreadParticipant(ctx, target); err != nil {
		return err
	}
	return tx.PutThreadParticipant(ctx, self)
}

func applyThreadDelete(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if _, err := requireGroupOwner(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	parts, err := tx.ListThreadParticipants(ctx, op.EntityID)
	if err != nil {
		return err
	}
	ids := make([]string, 0, len(parts))
	for _, p := range parts {
		ids = append(ids, p.ActorID)
	}
	sort.Strings(ids)
	// The thread is gone after this op, so its audience travels in the payload.
	if op.Payload, err = json.Marshal(map[string]any{"participantIds": ids}); err != nil {
		return err
	}
	return tx.DeleteThread(ctx, op.EntityID)
}

// leaveGroup takes actorID out of a group. When they were its only owner the oldest
// remaining participant becomes owner; when nobody is left the group is deleted.
func leaveGroup(ctx context.Context, tx store.Tx, threadID, actorID string) (newOwnerID string, deleted bool, err error) {
	if err := tx.DeleteThreadParticipant(ctx, threadID, actorID); err != nil {
		return "", false, err
	}
	rest, err := tx.ListThreadParticipants(ctx, threadID)
	if err != nil {
		return "", false, err
	}
	if len(rest) == 0 {
		return "", true, tx.DeleteThread(ctx, threadID)
	}
	for _, p := range rest {
		if p.Role == domain.ThreadRoleOwner {
			return "", false, nil
		}
	}
	heir := rest[0]
	heir.Role = domain.ThreadRoleOwner
	return heir.ActorID, false, tx.PutThreadParticipant(ctx, &heir)
}

// removePayload is what thread.participant.remove carries once applied.
func removePayload(actorID, newOwnerID string, deleted bool) (json.RawMessage, error) {
	out := map[string]any{"actorId": actorID}
	if newOwnerID != "" {
		out["newOwnerId"] = newOwnerID
	}
	if deleted {
		out["deleted"] = true
	}
	return json.Marshal(out)
}
```

`applyThreadParticipantRemove`: después del chequeo de owner, reemplazar
`return tx.DeleteThreadParticipant(...)` por:

```go
	newOwner, deleted, err := leaveGroup(ctx, tx, op.EntityID, p.ActorID)
	if err != nil {
		return err
	}
	op.Payload, err = removePayload(p.ActorID, newOwner, deleted)
	return err
```

`applyThreadParticipantAdd`: borrar el manejo de `p.Role` y el campo `Role` de
`threadParticipantPayload`; antes del `Put`, si ya es participante, `return nil`:

```go
	if existing, err := tx.GetThreadParticipant(ctx, op.EntityID, p.ActorID); err == nil && existing != nil {
		return nil
	} else if err != nil && !notFound(err) {
		return err
	}
	return tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{
		ThreadID: op.EntityID, ActorID: p.ActorID, ActorKind: domain.ActorUser, Role: domain.ThreadRoleWatcher, CreatedAt: now,
	})
```

(Si `threadParticipantPayload` también lo usa `thread.create` con `role`, dejar el campo en
el struct del create y sacarlo solo del de add.)

`apply.go`: casos `OpThreadTransfer → applyThreadTransfer(ctx, tx, op)` y
`OpThreadDelete → applyThreadDelete(ctx, tx, op)`.

`visible.go`, en `VisibleOps`: `if visibleOp(...) || removesViewer(op, viewerID) || deletedFor(op, viewerID)` con

```go
// deletedFor reports whether op deleted a thread viewerID was in.
func deletedFor(op domain.Op, viewerID string) bool {
	if op.Op != domain.OpThreadDelete {
		return false
	}
	var p struct {
		ParticipantIDs []string `json:"participantIds"`
	}
	_ = json.Unmarshal(op.Payload, &p)
	return slices.Contains(p.ParticipantIDs, viewerID)
}
```

`ops/members.go`:

```go
package ops

// RemoveMember takes userID out of the workspace in one transaction: out of each of its
// groups (one thread.participant.remove op per group, by actorID, with the owner
// hand-over), then out of the workspace and, when it was their last project there, out of
// the org. The caller has already checked who may do this; the returned ops are for the hub.
func RemoveMember(ctx context.Context, st store.Store, workspaceID, actorID, userID string) ([]domain.Op, error) {
	var applied []domain.Op
	err := st.Apply(ctx, workspaceID, func(ctx context.Context, tx store.Tx) error {
		now := time.Now().UTC()
		groups, err := tx.GroupThreadsWithParticipant(ctx, userID)
		if err != nil {
			return err
		}
		for _, threadID := range groups {
			newOwner, deleted, err := leaveGroup(ctx, tx, threadID, userID)
			if err != nil {
				return err
			}
			payload, err := removePayload(userID, newOwner, deleted)
			if err != nil {
				return err
			}
			id, err := crypto.RandomID("op")
			if err != nil {
				return err
			}
			op := domain.Op{ID: id, Op: domain.OpThreadParticipantRemove, EntityType: "thread", EntityID: threadID,
				Payload: payload, ActorID: actorID, ActorKind: domain.ActorUser, At: now}
			seq, err := tx.AppendOp(ctx, &op)
			if err != nil {
				return err
			}
			op.Seq = &seq
			applied = append(applied, op)
		}
		return tx.RemoveWorkspaceMember(ctx, userID)
	})
	return applied, err
}
```

(imports: `context`, `time`, `crypto` del server, `domain`, `store`. Si `Op.Seq` es `int64`
en vez de `*int64`, asignar directo; si `AppendOp` ya completa `op.Seq`, no reasignar.)

- [ ] **Step 3: correr**

Run: `cd server && go vet ./... && go test ./...`
Expected: PASS.

- [ ] **Step 4: commit**

```bash
git add server/internal/domain server/internal/ops
git commit -m "feat(server): transferir y borrar grupos, owner que sale traspasa, sin ascensos (fase 10b)"
```

---

### Task 3: endpoints y avisos del hub

**Files:**
- Modify: `server/internal/api/projects.go`, `server/internal/api/tenancy.go`, `server/internal/api/server.go`, `server/internal/ws/hub.go`
- Test: `server/internal/api/members_test.go`, `server/internal/ws/hub_test.go` (o el archivo de tests del hub que exista)

**Interfaces:**
- Consumes: `ops.RemoveMember`, `store.DeleteWorkspace` (tareas 1 y 2).
- Produces (Go, `ws.Hub`): `func (h *Hub) Resync(workspaceID string)`;
  `func (h *Hub) Revoke(workspaceID, userID string)` (`userID == ""` = todos).
- Produces (HTTP): `PATCH|DELETE /v1/workspaces/{id}/members/{userId}`, `DELETE /v1/workspaces/{id}`.

- [ ] **Step 1: tests (fallan)**

`server/internal/api/members_test.go` (usa `person` de `projects_test.go`):

```go
package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

func (h *harness) member(id string, role domain.OrgRole) string {
	h.t.Helper()
	tok := h.person(id)
	n := time.Now()
	if err := h.store.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: testfixture.OrgID, UserID: id, Role: domain.RoleMember, CreatedAt: n}); err != nil {
		h.t.Fatal(err)
	}
	if err := h.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: id, Role: role, CreatedAt: n}); err != nil {
		h.t.Fatal(err)
	}
	return tok
}

const membersPath = "/v1/workspaces/" + testfixture.WorkspaceID + "/members/"

func TestUpdateMemberRules(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	adm := h.member("adm", domain.RoleAdmin)
	mem := h.member("mem", domain.RoleMember)

	h.expect(h.do("PATCH", membersPath+"adm", mem, map[string]any{"role": "member"}), http.StatusForbidden)
	h.expect(h.do("PATCH", membersPath+testfixture.DefaultUserID, adm, map[string]any{"role": "member"}), http.StatusForbidden)
	h.expect(h.do("PATCH", membersPath+"mem", adm, map[string]any{"role": "owner"}), http.StatusForbidden)
	h.expect(h.do("PATCH", membersPath+"mem", adm, map[string]any{"role": "boss"}), http.StatusBadRequest)
	h.expect(h.do("PATCH", membersPath+"ghost", adm, map[string]any{"role": "admin"}), http.StatusNotFound)
	res := h.expect(h.do("PATCH", membersPath+"mem", adm, map[string]any{"role": "admin"}), http.StatusOK)
	if str(res.body, "role") != "admin" || str(res.body, "user", "id") != "mem" {
		t.Fatalf("patched = %v", res.body)
	}
	res = h.expect(h.do("PATCH", membersPath+testfixture.DefaultUserID, owner, map[string]any{"role": "admin"}), http.StatusConflict)
	if errorCode(res) != "conflict" {
		t.Fatalf("last owner: %v", res.body)
	}
	h.expect(h.do("PATCH", membersPath+"adm", owner, map[string]any{"role": "owner"}), http.StatusOK)
	h.expect(h.do("PATCH", membersPath+testfixture.DefaultUserID, owner, map[string]any{"role": "admin"}), http.StatusOK)
}

func TestRemoveAndLeaveMember(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	adm := h.member("adm", domain.RoleAdmin)
	mem := h.member("mem", domain.RoleMember)
	h.member("other", domain.RoleMember)

	h.expect(h.do("DELETE", membersPath+"other", mem, nil), http.StatusForbidden)
	h.expect(h.do("DELETE", membersPath+testfixture.DefaultUserID, adm, nil), http.StatusForbidden)
	h.expect(h.do("DELETE", membersPath+testfixture.DefaultUserID, owner, nil), http.StatusConflict)
	h.expect(h.do("DELETE", membersPath+"ghost", adm, nil), http.StatusNotFound)
	h.expect(h.do("DELETE", membersPath+"other", adm, nil), http.StatusNoContent)
	h.expect(h.do("DELETE", membersPath+"mem", mem, nil), http.StatusNoContent) // leaving
	h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/snapshot", mem, nil), http.StatusForbidden)
	if _, err := h.store.GetOrgMembership(ctx, testfixture.OrgID, "mem"); err == nil {
		t.Fatal("org membership kept with no project left")
	}
}

func TestDeleteWorkspace(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	adm := h.member("adm", domain.RoleAdmin)
	path := "/v1/workspaces/" + testfixture.WorkspaceID
	h.expect(h.do("DELETE", path, adm, nil), http.StatusForbidden)
	h.expect(h.do("DELETE", path, owner, nil), http.StatusNoContent)
	h.expect(h.do("GET", path+"/snapshot", owner, nil), http.StatusNotFound)
	h.expect(h.do("DELETE", path, owner, nil), http.StatusNotFound)
}

func TestOrgListsNeedOrgAdmin(t *testing.T) {
	h := newHarness(t, false)
	mem := h.member("mem", domain.RoleMember)
	h.expect(h.do("GET", "/v1/orgs/"+testfixture.OrgID+"/members", mem, nil), http.StatusForbidden)
	h.expect(h.do("GET", "/v1/orgs/"+testfixture.OrgID+"/agents", mem, nil), http.StatusForbidden)
	h.expect(h.do("GET", "/v1/orgs/"+testfixture.OrgID+"/members", h.tokenFor(testfixture.DefaultUserID), nil), http.StatusOK)
}
```

Test del hub: en el archivo de tests del paquete `ws` (o `api/stream_test.go`, que ya abre
WebSockets reales: seguir su patrón para conectar como un usuario y leer frames), agregar
`TestRevokeAndResyncFrames`: conecta `mem` y `owner` al stream del workspace del fixture,
manda `hello`, espera `welcome`; llama `DELETE membersPath+"mem"` con el token del owner;
`mem` recibe `{"type":"revoked"}` y luego el cierre; `owner` recibe `{"type":"resync"}`
(puede llegar antes un frame `ops` con el `thread.participant.remove` si `mem` estaba en un
grupo: leer hasta encontrar `resync`, con un timeout de 2 s).

Run: `cd server && go test ./internal/api -run 'Member|DeleteWorkspace|OrgLists|Revoke'` —
Expected: FAIL.

- [ ] **Step 2: hub**

`ws/hub.go`:

```go
// Resync tells every connection of the workspace that something outside the oplog changed
// (a membership): clients refetch the snapshot.
func (h *Hub) Resync(workspaceID string) {
	for _, conn := range h.conns(workspaceID) {
		_ = conn.send(context.Background(), map[string]string{"type": "resync"})
	}
}

// Revoke ends access: it sends "revoked" to userID's connections (every connection when
// userID is empty) and closes them, so the client stops reconnecting.
func (h *Hub) Revoke(workspaceID, userID string) {
	for _, conn := range h.allConns(workspaceID) {
		if userID != "" && conn.userID != userID {
			continue
		}
		_ = conn.send(context.Background(), map[string]string{"type": "revoked"})
		_ = conn.c.Close(websocket.StatusNormalClosure, "access revoked")
	}
}
```

`allConns` es `conns` sin el filtro `helloed` (extraer el cuerpo común con un parámetro
`onlyHelloed bool`).

- [ ] **Step 3: handlers**

En `projects.go`:

```go
// targetMember loads {userId}'s membership in ws: not_found when they are not a member.
func (s *Server) targetMember(w http.ResponseWriter, r *http.Request, ws *domain.Workspace) (*domain.WorkspaceMembership, bool) {
	m, err := s.store.GetWorkspaceMembership(r.Context(), ws.ID, chi.URLParam(r, "userId"))
	if err != nil {
		s.storeError(w, r, err, "not a member of this project", "conflict")
		return nil, false
	}
	return m, true
}

// ownerCount is how many owners the workspace has.
func (s *Server) ownerCount(r *http.Request, workspaceID string) (int, error) {
	members, err := s.store.ListWorkspaceMembers(r.Context(), workspaceID)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, m := range members {
		if m.Role == domain.RoleOwner {
			n++
		}
	}
	return n, nil
}

// handleUpdateMember is PATCH /v1/workspaces/{id}/members/{userId}.
func (s *Server) handleUpdateMember(w http.ResponseWriter, r *http.Request) {
	ws, me, ok := s.projectAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		Role domain.OrgRole `json:"role"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	if !req.Role.Valid() {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "role must be owner, admin, member or guest")
		return
	}
	target, ok := s.targetMember(w, r, ws)
	if !ok {
		return
	}
	if me.Role != domain.RoleOwner && (target.Role == domain.RoleOwner || req.Role == domain.RoleOwner) {
		writeError(w, http.StatusForbidden, CodeForbidden, "only owners change owners")
		return
	}
	if target.Role == domain.RoleOwner && req.Role != domain.RoleOwner {
		n, err := s.ownerCount(r, ws.ID)
		if err != nil {
			s.internal(w, r, err)
			return
		}
		if n <= 1 {
			writeError(w, http.StatusConflict, CodeConflict, "a project needs an owner")
			return
		}
	}
	target.Role = req.Role
	if err := s.store.PutWorkspaceMembership(r.Context(), target); err != nil {
		s.internal(w, r, err)
		return
	}
	user, err := s.store.GetUser(r.Context(), target.UserID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	if s.hub != nil {
		s.hub.Resync(ws.ID)
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": toUserDTO(*user), "role": target.Role})
}

// handleRemoveMember is DELETE /v1/workspaces/{id}/members/{userId}: leaving when the
// user is the caller, removing someone otherwise.
func (s *Server) handleRemoveMember(w http.ResponseWriter, r *http.Request) {
	ws, me, ok := s.projectMember(w, r)
	if !ok {
		return
	}
	target, ok := s.targetMember(w, r, ws)
	if !ok {
		return
	}
	if target.UserID != me.UserID {
		if !me.Role.CanAdmin() {
			writeError(w, http.StatusForbidden, CodeForbidden, "only project owners and admins can do this")
			return
		}
		if me.Role != domain.RoleOwner && target.Role == domain.RoleOwner {
			writeError(w, http.StatusForbidden, CodeForbidden, "only owners remove owners")
			return
		}
	}
	if target.Role == domain.RoleOwner {
		n, err := s.ownerCount(r, ws.ID)
		if err != nil {
			s.internal(w, r, err)
			return
		}
		if n <= 1 {
			writeError(w, http.StatusConflict, CodeConflict, "transfer ownership first")
			return
		}
	}
	applied, err := ops.RemoveMember(r.Context(), s.store, ws.ID, me.UserID, target.UserID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	if s.hub != nil {
		s.hub.Revoke(ws.ID, target.UserID)
		if len(applied) > 0 {
			s.hub.Broadcast(ws.ID, applied)
		}
		s.hub.Resync(ws.ID)
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleDeleteWorkspace is DELETE /v1/workspaces/{id}: owners only.
func (s *Server) handleDeleteWorkspace(w http.ResponseWriter, r *http.Request) {
	ws, me, ok := s.projectMember(w, r)
	if !ok {
		return
	}
	if me.Role != domain.RoleOwner {
		writeError(w, http.StatusForbidden, CodeForbidden, "only project owners can delete it")
		return
	}
	if err := s.store.DeleteWorkspace(r.Context(), ws.ID); err != nil {
		s.storeError(w, r, err, "workspace not found", "conflict")
		return
	}
	if s.hub != nil {
		s.hub.Revoke(ws.ID, "")
	}
	w.WriteHeader(http.StatusNoContent)
}
```

(`ops` es `github.com/frannpineroo/teamup/server/internal/ops`; si `s.hub` se llama distinto,
usar el campo que usa `handleMutations`.)

`tenancy.go`: en `handleListMembers` y `handleListAgents`, después de `orgMembership`,
agregar:

```go
	if !m.Role.CanAdmin() {
		writeError(w, http.StatusForbidden, CodeForbidden, "only organization owners and admins can list this")
		return
	}
```

`server.go`:

```go
			r.Delete("/workspaces/{id}", s.handleDeleteWorkspace)
			r.Patch("/workspaces/{id}/members/{userId}", s.handleUpdateMember)
			r.Delete("/workspaces/{id}/members/{userId}", s.handleRemoveMember)
```

- [ ] **Step 4: correr**

Run: `cd server && go vet ./... && go test ./...`
Expected: PASS (si algún test viejo lista miembros de org con un member, ajustarlo a un admin
y anotar el ruling).

- [ ] **Step 5: commit**

```bash
git add server/internal
git commit -m "feat(server): roles, bajas y borrado de proyectos con avisos por WebSocket (fase 10b)"
```

---

### Task 4: desktop

**Files:**
- Modify: `desktop/internal/syncsvc/loop.go`, `desktop/internal/syncsvc/workspace.go`, `desktop/internal/bridge/projects.go`, `desktop/internal/bridge/bridge.go`, `desktop/internal/fakeserver/fakeserver.go`, `desktop/internal/shell/bridgeshim.go`
- Test: `desktop/internal/syncsvc/live_test.go`, `desktop/internal/bridge/projects_test.go`, `desktop/internal/bridge/bridge_test.go`

**Interfaces:**
- Produces (Go, `syncsvc.Status`): campo `Revoked bool \`json:"revoked,omitempty"\``.
- Produces (Go, bridge): `UpdateMember(workspaceID, userID, role string) (json.RawMessage, error)`,
  `RemoveMember(workspaceID, userID string) error`, `DeleteWorkspace(workspaceID string) error`.
- Produces (fakeserver): `SendFrame(v any)` (manda un frame a cada stream abierto); rutas
  `PATCH|DELETE /v1/workspaces/{id}/members/{userId}` y `DELETE /v1/workspaces/{id}` en
  `handleOrg`.

- [ ] **Step 1: tests (fallan)**

`live_test.go`:

```go
func TestResyncFrameRefetchesSnapshot(t *testing.T) {
	srv, w, rec, _ := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	before := srv.SnapshotCalls()
	srv.SendFrame(map[string]string{"type": "resync"})
	rec.waitFor(t, "resync status", func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return ok && s.Resync
	})
	if srv.SnapshotCalls() <= before {
		t.Fatal("snapshot was not refetched")
	}
}

func TestRevokedFrameStopsReconnecting(t *testing.T) {
	srv, w, rec, _ := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	srv.SendFrame(map[string]string{"type": "revoked"})
	rec.waitFor(t, "revoked status", func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return ok && s.Revoked
	})
	// No reconnect follows: the next statuses never say "connecting" again.
	time.Sleep(300 * time.Millisecond)
	statuses := rec.statusesAfterRevoked()
	for _, s := range statuses {
		if s.Status == "connecting" {
			t.Fatalf("reconnected after revoke: %+v", statuses)
		}
	}
}
```

`rec.statusesAfterRevoked()` devuelve los `Status` registrados después del primero con
`Revoked`; agregarlo al recorder de los tests de `syncsvc` (o filtrar en el test con lo que
el recorder ya exponga). Si `setup` usa un `Sleep` falso que no espera, el "no reconecta" se
verifica igual porque `run` vuelve antes de dormir.

`projects_test.go`:

```go
func TestMemberAndDeleteCallsHitTheServer(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.UpdateMember("ws", "u2", "admin"); err != nil {
		t.Fatal(err)
	}
	if err := b.RemoveMember("ws", "u2"); err != nil {
		t.Fatal(err)
	}
	if err := b.DeleteWorkspace("ws"); err != nil {
		t.Fatal(err)
	}
	want := []string{
		`PATCH /v1/workspaces/ws/members/u2 {"role":"admin"}`,
		`DELETE /v1/workspaces/ws/members/u2 `,
		`DELETE /v1/workspaces/ws `,
	}
	if got := srv.OrgCalls(); !slices.Equal(got, want) {
		t.Fatalf("calls = %q", got)
	}
}

func TestLeavingStopsSyncingThatProject(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	if err := b.RemoveMember("ws", srv.UserID()); err != nil {
		t.Fatal(err)
	}
	if _, err := b.GitStatus(); errCode(err) != "not_linked" {
		t.Fatalf("git after leaving: %v", err)
	}
}
```

`srv.UserID()` devuelve el id del usuario de la sesión falsa (agregarlo si no existe: el
campo `userID` o lo que devuelva `s.user()`). `TestMethodSetMatchesBridgeApi` agrega
`"DeleteWorkspace"`, `"RemoveMember"`, `"UpdateMember"` en orden alfabético.

Run: `cd desktop && go test ./internal/syncsvc ./internal/bridge` — Expected: FAIL.

- [ ] **Step 2: implementación**

`syncsvc/workspace.go`: `Revoked bool \`json:"revoked,omitempty"\`` en `Status`.

`syncsvc/loop.go`:

```go
// errRevoked ends the loop for good: the server took this user's access away.
var errRevoked = errors.New("syncsvc: access revoked")
```

En el `switch f.Type`:

```go
			case "resync":
				if _, err := w.fetchSnapshot(ctx); err != nil {
					return err
				}
				w.status(Status{Status: "syncing", Resync: true})
				w.status(Status{Status: "live"})
			case "revoked":
				return errRevoked
```

En `run`, después del chequeo de `auth.ErrSignedOut`:

```go
		if errors.Is(err, errRevoked) {
			w.status(Status{Status: "error", Detail: "access revoked", Revoked: true})
			return
		}
```

`bridge/projects.go`:

```go
func (b *Bridge) UpdateMember(workspaceID, userID, role string) (json.RawMessage, error) {
	out, err := b.org(http.MethodPatch,
		"/v1/workspaces/"+url.PathEscape(workspaceID)+"/members/"+url.PathEscape(userID), map[string]string{"role": role})
	if err != nil {
		return nil, err
	}
	b.refreshMe()
	return out, nil
}

// RemoveMember removes userID from the project; for the signed-in user it is leaving, so
// this device stops syncing the project first.
func (b *Bridge) RemoveMember(workspaceID, userID string) error {
	if userID == b.userID(context.Background()) {
		b.forget(workspaceID)
	}
	_, err := b.org(http.MethodDelete,
		"/v1/workspaces/"+url.PathEscape(workspaceID)+"/members/"+url.PathEscape(userID), nil)
	if err == nil {
		b.refreshMe()
	}
	return err
}

// DeleteWorkspace deletes the project; this device stops syncing it first.
func (b *Bridge) DeleteWorkspace(workspaceID string) error {
	b.forget(workspaceID)
	_, err := b.org(http.MethodDelete, "/v1/workspaces/"+url.PathEscape(workspaceID), nil)
	if err == nil {
		b.refreshMe()
	}
	return err
}

// forget stops syncing workspaceID and, when it is the active one, leaves it.
func (b *Bridge) forget(workspaceID string) {
	if b.activeID() == workspaceID {
		b.setActive("")
	}
	b.mu.Lock()
	w := b.workspaces[workspaceID]
	delete(b.workspaces, workspaceID)
	b.mu.Unlock()
	if w != nil {
		w.Stop()
	}
}
```

`CloseWorkspace` pasa a `id := b.activeID(); if id != "" { b.forget(id) }; return nil`.
`b.userID(ctx)` ya existe en el bridge (lo usa `pushes.go`); verificar que devuelva el id de
la sesión cacheada.

`fakeserver.go`: rutas nuevas apuntando a `handleOrg`; y

```go
// SendFrame sends v to every open stream.
func (s *Server) SendFrame(v any) {
	s.mu.Lock()
	open := make([]*stream, 0, len(s.streams))
	for st := range s.streams {
		open = append(open, st)
	}
	s.mu.Unlock()
	for _, st := range open {
		st.send(v)
	}
}
```

`shell/bridgeshim.go`: agregar `"UpdateMember", "RemoveMember", "DeleteWorkspace"` a `Methods`.

- [ ] **Step 3: correr**

Run: `cd desktop && go vet ./... && go test ./...`
Expected: PASS.

- [ ] **Step 4: commit**

```bash
git add desktop
git commit -m "feat(desktop): miembros y borrado de proyectos, frames resync y revoked (fase 10b)"
```

---

### Task 5: frontend — cliente y dominio

**Files:**
- Modify: `frontend/src/client/types.ts`, `frontend/src/client/bridgeClient.ts`, `frontend/src/test/fakeClient.ts`, `frontend/src/domain/ops.ts`, `frontend/src/domain/apply.ts`, `frontend/src/store/workspace.tsx`
- Test: `frontend/src/client/bridgeClient.test.ts`, `frontend/src/domain/apply.test.ts`, `frontend/src/store/workspace.test.tsx`

**Interfaces:**
- Produces (TS, `WorkspaceClient`): `updateMember(workspaceId, userId, role: OrgRole): Promise<OrgMember>`,
  `removeMember(workspaceId, userId): Promise<void>`, `deleteWorkspace(workspaceId): Promise<void>`.
- Produces (TS, `SubscriptionHandlers`): `onRevoked?: () => void`.
- Produces (TS, ops): `'thread.transfer': { actorId: Id }`; `'thread.delete': { participantIds?: Id[] }`;
  `'thread.participant.add': { actorId: Id; actorKind: ActorKind }` (sin `role`);
  `'thread.participant.remove': { actorId: Id; newOwnerId?: Id; deleted?: boolean }`.
- Produces (TS, dominio): acciones `{ type: 'transfer-group'; threadId; memberId }` y
  `{ type: 'delete-group'; threadId }` en `Action`.

- [ ] **Step 1: tests (fallan)**

`bridgeClient.test.ts` (con `installBridge` existente):

```ts
it('maps the member and delete calls', async () => {
  const api = installBridge({
    UpdateMember: vi.fn(async () => ({ user: { id: 'u2' }, role: 'admin' })),
    RemoveMember: vi.fn(async () => undefined),
    DeleteWorkspace: vi.fn(async () => undefined),
  })
  const c = new BridgeClient()
  expect((await c.updateMember('ws', 'u2', 'admin')).role).toBe('admin')
  expect(api.UpdateMember).toHaveBeenCalledWith('ws', 'u2', 'admin')
  await c.removeMember('ws', 'u2')
  expect(api.RemoveMember).toHaveBeenCalledWith('ws', 'u2')
  await c.deleteWorkspace('ws')
  expect(api.DeleteWorkspace).toHaveBeenCalledWith('ws')
})
```

y en el test de `subscribe`/status (si existe uno que emite `teamup:status`; si no, uno
nuevo con `window.wails.Events.On` falso como en el test de terminal): un status
`{ status: 'error', revoked: true }` llama `handlers.onRevoked`.

`apply.test.ts` (con los builders del archivo: un grupo `g1` con participantes `u1` owner,
`u2`, `u3` y un mensaje):

```ts
it('thread.transfer swaps owner and watcher', () => {
  const next = applyOps(withGroup(), [serverOp('thread.transfer', 'g1', { actorId: 'u2' }, 10, 'u1')])
  const roles = Object.fromEntries(next.participantsByThread.g1.map((p) => [p.actorId, p.role]))
  expect(roles).toMatchObject({ u1: 'watcher', u2: 'owner' })
})

it('thread.delete drops the thread and everything in it', () => {
  const next = applyOps(withGroup(), [serverOp('thread.delete', 'g1', { participantIds: ['u1', 'u2', 'u3'] }, 10, 'u1')])
  expect(next.threads.g1).toBeUndefined()
  expect(next.participantsByThread.g1).toBeUndefined()
  expect(next.messageIdsByThread.g1).toBeUndefined()
  expect(Object.values(next.messages).some((m) => m.threadId === 'g1')).toBe(false)
})

it('participant.remove applies the hand-over and the deletion the server decided', () => {
  let next = applyOps(withGroup(), [serverOp('thread.participant.remove', 'g1', { actorId: 'u1', newOwnerId: 'u2' }, 10, 'u1')])
  expect(next.participantsByThread.g1.find((p) => p.actorId === 'u2')?.role).toBe('owner')
  next = applyOps(next, [serverOp('thread.participant.remove', 'g1', { actorId: 'u3', deleted: true }, 11, 'u3')])
  expect(next.threads.g1).toBeUndefined()
})
```

`withGroup()` arma `Entities` con `fromSnapshot` de un `snapshotDTO` con ese grupo (usar los
builders de `test/builders.ts`; si no hay un builder de hilos con participantes, armarlo
inline en el test).

`workspace.test.tsx`:

```tsx
it('calls onLost when the access is revoked or a resync snapshot is forbidden', async () => {
  const client = await freshClient()
  const { WorkspaceProvider } = await import('./workspace')
  const onLost = vi.fn()
  render(
    <WorkspaceProvider workspaceId="ws-1" onLost={onLost}>
      <span />
    </WorkspaceProvider>,
  )
  await waitFor(() => expect(client.handlers).not.toBeNull())
  act(() => client.handlers!.onRevoked?.())
  expect(onLost).toHaveBeenCalledTimes(1)
  client.snapshot = async () => {
    throw Object.assign(new Error('gone'), { code: 'not_found' })
  }
  act(() => client.handlers!.onResync())
  await waitFor(() => expect(onLost).toHaveBeenCalledTimes(2))
})
```

Run: `cd frontend && npx vitest run src/client src/domain src/store/workspace.test.tsx` —
Expected: FAIL.

- [ ] **Step 2: implementación**

`types.ts`: los tres métodos en `WorkspaceClient` (bloque de proyectos) y
`onRevoked?: () => void` en `SubscriptionHandlers` (comentario: "Access to this project
ended (removed, or the project was deleted); the stream does not reconnect.").

`bridgeClient.ts`: `BridgeApi` agrega
`UpdateMember(workspaceId: string, userId: string, role: OrgRole): Promise<OrgMember>`,
`RemoveMember(workspaceId: string, userId: string): Promise<void>`,
`DeleteWorkspace(workspaceId: string): Promise<void>`; métodos con `viaBridge`; en el
listener de `teamup:status`, el tipo del frame suma `revoked?: boolean` y
`if (frame.revoked) handlers.onRevoked?.()` antes de `onStatus`.

`fakeClient.ts`: `updateMember = vi.fn(async (_ws, userId, role) => ({ user: this.members.find((m) => m.user.id === userId)?.user ?? user(userId), role }))`
(actualiza `this.members`), `removeMember = vi.fn(async (_ws, userId) => { this.members = this.members.filter((m) => m.user.id !== userId) })`,
`deleteWorkspace = vi.fn(async () => {})`. Importar `user` de `./builders`.

`domain/ops.ts`: payloads de Interfaces; `'thread.transfer': 'thread'` y
`'thread.delete': 'thread'` en el mapa de entidades; agregarlos a la unión `OpName`.

`domain/apply.ts`:

```ts
/** Removes a thread and everything hanging from it. */
function dropThread(entities: Entities, threadId: Id): Entities {
  const messageIds = new Set(entities.messageIdsByThread[threadId] ?? [])
  const omit = <T,>(rec: Record<Id, T>) => {
    const { [threadId]: _, ...rest } = rec
    return rest
  }
  return {
    ...entities,
    threads: omit(entities.threads),
    participantsByThread: omit(entities.participantsByThread),
    contextsByThread: omit(entities.contextsByThread),
    chatConfigs: omit(entities.chatConfigs),
    readsByThread: omit(entities.readsByThread),
    messageIdsByThread: omit(entities.messageIdsByThread),
    messages: Object.fromEntries(Object.entries(entities.messages).filter(([id, m]) => !messageIds.has(id) && m.threadId !== threadId)),
  }
}
```

`applyParticipant` (remove): después de filtrar, si `payload.deleted` → `return dropThread(next, op.entityId)`;
si `payload.newOwnerId` → marcar ese participante `role: 'owner'`. (add): ignora `role`,
siempre `'watcher'`.

Casos nuevos en el switch:

```ts
    case 'thread.transfer': {
      const { actorId } = op.payload as Op<'thread.transfer'>['payload']
      const current = next.participantsByThread[op.entityId] ?? []
      next = {
        ...next,
        participantsByThread: {
          ...next.participantsByThread,
          [op.entityId]: current.map((p) =>
            p.actorId === actorId ? { ...p, role: 'owner' } : p.actorId === op.actorId ? { ...p, role: 'watcher' } : p,
          ),
        },
      }
      break
    }
    case 'thread.delete':
      next = dropThread(next, op.entityId)
      break
```

`store/workspace.tsx`:
- `reloadSnapshot`: agregar `.catch((err) => { const code = errorCode(err); if ((code === 'forbidden' || code === 'not_found') && onLostRef.current) onLostRef.current() })`;
- en `client.subscribe(...)`: `onRevoked: () => onLostRef.current?.()`;
- `Action` suma `transfer-group` y `delete-group`; en el reducer de acciones:

```ts
      case 'transfer-group':
        mutate([makeOp(author(), 'thread.transfer', action.threadId, { actorId: action.memberId })])
        return
      case 'delete-group':
        mutate([makeOp(author(), 'thread.delete', action.threadId, {})])
        openChannel(generalThreadId(entities.workspace.id))
        return
```

(`onLostRef` existe desde la fase 10; `reloadSnapshot` está declarado antes que él: moverlo
o leer el ref dentro del callback, que corre después.)

- [ ] **Step 3: correr**

Run: `cd frontend && npx tsc -b && npm run lint && npx vitest run`
Expected: PASS.

- [ ] **Step 4: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): cliente y dominio de miembros, grupos y acceso revocado (fase 10b)"
```

---

### Task 6: frontend — Settings, Team y grupos

**Files:**
- Modify: `frontend/src/views/Settings.tsx`, `frontend/src/views/Team.tsx`, `frontend/src/components/GroupDialogs.tsx`, `frontend/src/index.css`
- Test: `frontend/src/views/Settings.test.tsx`, `frontend/src/views/Team.test.tsx`, `frontend/src/components/GroupDialogs.test.tsx`

**Interfaces:**
- Consumes: `client.updateMember/removeMember/deleteWorkspace`, acciones `transfer-group` /
  `delete-group` (tarea 5), `useSession()` (`refresh`, `goHome`).

- [ ] **Step 1: tests (fallan)**

`Settings.test.tsx` (el `bootSettings(role)` existente; `members` con `user-1` (rol del
test), `user-2` member y, para estos casos, `user-3` owner):

```tsx
it('an admin changes a role and removes someone, but cannot touch owners', async () => {
  const { client } = await bootSettings('admin')
  client.members.push({ user: user('user-3', 'Olga'), role: 'owner' })
  const list = await screen.findByRole('list', { name: 'Members' })
  await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3))
  expect(within(list).queryByLabelText('Role of Olga')).toBeNull()
  const anaRole = within(list).getByLabelText('Role of Ana') as HTMLSelectElement
  expect([...anaRole.options].map((o) => o.value)).not.toContain('owner')
  fireEvent.change(anaRole, { target: { value: 'admin' } })
  await waitFor(() => expect(client.updateMember).toHaveBeenCalledWith('ws-1', 'user-2', 'admin'))
  fireEvent.click(within(list).getByRole('button', { name: 'Remove Ana' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(client.removeMember).toHaveBeenCalledWith('ws-1', 'user-2'))
})

it('leaving goes home without the lost-access notice', async () => {
  const { client, sessionApi } = await bootSettings('member')
  fireEvent.click(screen.getByRole('button', { name: 'Leave project…' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Leave' }))
  await waitFor(() => expect(client.removeMember).toHaveBeenCalledWith('ws-1', 'user-1'))
  expect(sessionApi.refresh).toHaveBeenCalled()
  expect(sessionApi.goHome).toHaveBeenCalledWith()
})

it('the last owner leaving sees why it failed', async () => {
  const { client } = await bootSettings('owner')
  client.removeMember.mockRejectedValueOnce(Object.assign(new Error('transfer ownership first'), { code: 'conflict' }))
  fireEvent.click(screen.getByRole('button', { name: 'Leave project…' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Leave' }))
  expect(await screen.findByText('Transfer ownership first')).toBeTruthy()
})

it('deleting needs the exact name and calls once', async () => {
  const { client, sessionApi } = await bootSettings('owner')
  fireEvent.click(screen.getByRole('button', { name: 'Delete project…' }))
  const del = await screen.findByRole('button', { name: 'Delete' })
  expect((del as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Type the project name'), { target: { value: 'Workspace' } })
  fireEvent.click(del)
  fireEvent.click(del)
  await waitFor(() => expect(sessionApi.goHome).toHaveBeenCalled())
  expect(client.deleteWorkspace).toHaveBeenCalledTimes(1)
})

it('only owners see the danger zone', async () => {
  await bootSettings('admin')
  expect(screen.queryByRole('button', { name: 'Delete project…' })).toBeNull()
})
```

`Team.test.tsx`: el test "the people list shows what a working teammate works on" espía
`listMembers`; cambiarlo a `listWorkspaceMembers` y agregar un caso que verifique que Team no
llama `listMembers`.

`GroupDialogs.test.tsx` (con el patrón existente del archivo):

```tsx
it('the owner transfers the group and deletes it', async () => {
  // boot with a group owned by user-1 with user-2 inside, open GroupMembersDialog
  fireEvent.change(screen.getByLabelText('New owner'), { target: { value: 'user-2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Transfer' }))
  expect(client.mutated.flat().some((o) => o.op === 'thread.transfer' && (o.payload as { actorId: string }).actorId === 'user-2')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Delete group…' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Delete group' }))
  expect(client.mutated.flat().some((o) => o.op === 'thread.delete')).toBe(true)
})

it('a watcher sees neither transfer nor delete', async () => {
  // same group, current user is not the owner
  expect(screen.queryByLabelText('New owner')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Delete group…' })).toBeNull()
})
```

(Completar el arranque con el helper que ya usa `GroupDialogs.test.tsx` para montar
`GroupMembersDialog` con un canal; el grupo debe tener `ownerIds` y `participantIds`.)

Run: `cd frontend && npx vitest run src/views/Settings.test.tsx src/views/Team.test.tsx src/components/GroupDialogs.test.tsx` — Expected: FAIL.

- [ ] **Step 2: Settings**

Reemplazar `Members` por:

```tsx
const ROLES: OrgRole[] = ['owner', 'admin', 'member', 'guest']

function Members({ workspaceId, myRole, myId }: { workspaceId: string; myRole: OrgRole; myId: string }) {
  const [members, setMembers] = useState<OrgMember[]>([])
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<OrgMember | null>(null)
  const busyRef = useRef(false)
  const canAdmin = myRole === 'owner' || myRole === 'admin'
  const load = useCallback(() => {
    client.listWorkspaceMembers(workspaceId).then(setMembers, (err) => setError(message(err)))
  }, [workspaceId])
  useEffect(load, [load])

  async function run(fn: () => Promise<unknown>) {
    if (busyRef.current) return
    busyRef.current = true
    setError(null)
    try {
      await fn()
      load()
    } catch (err) {
      setError(message(err))
    } finally {
      busyRef.current = false
    }
  }

  // Admins manage members and admins; only owners touch owners.
  const editable = (m: OrgMember) => canAdmin && m.user.id !== myId && (myRole === 'owner' || m.role !== 'owner')
  const choices = myRole === 'owner' ? ROLES : ROLES.filter((r) => r !== 'owner')

  return (
    <div className="settings-block">
      <h2>Members</h2>
      {error && <p className="form-error" role="alert">{error}</p>}
      <ul aria-label="Members" className="settings-list">
        {members.map((m) => (
          <li key={m.user.id}>
            <span>{m.user.name || m.user.email}</span>
            {editable(m) ? (
              <>
                <select aria-label={`Role of ${m.user.name}`} value={m.role}
                  onChange={(e) => void run(() => client.updateMember(workspaceId, m.user.id, e.target.value as OrgRole))}>
                  {choices.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <button className="btn" type="button" aria-label={`Remove ${m.user.name}`} onClick={() => setRemoving(m)}>
                  Remove
                </button>
              </>
            ) : (
              <span className="mute">{m.role}</span>
            )}
          </li>
        ))}
      </ul>
      {removing && (
        <ConfirmDialog
          label="Remove member"
          text={`Remove ${removing.user.name || removing.user.email} from this project?`}
          confirm="Remove"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const m = removing
            setRemoving(null)
            void run(() => client.removeMember(workspaceId, m.user.id))
          }}
        />
      )}
    </div>
  )
}
```

`ConfirmDialog` (en `Settings.tsx`, sobre `Dialog`): título = `label`, `<p>{text}</p>`,
botones Cancel y `confirm` (clase `btn danger`).

`LeaveProject` (visible para todos, debajo de Members):

```tsx
function LeaveProject({ workspaceId, myId }: { workspaceId: string; myId: string }) {
  const { refresh, goHome } = useSession()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)
  async function leave() {
    if (busyRef.current) return
    busyRef.current = true
    setAsking(false)
    try {
      await client.removeMember(workspaceId, myId)
      await refresh()
      goHome()
    } catch (err) {
      setError(errorCode(err) === 'conflict' ? 'Transfer ownership first' : message(err))
      busyRef.current = false
    }
  }
  return (
    <div className="settings-block">
      <button className="btn" type="button" onClick={() => setAsking(true)}>Leave project…</button>
      {error && <p className="form-error" role="alert">{error}</p>}
      {asking && (
        <ConfirmDialog label="Leave project" text="You will lose access to this project." confirm="Leave"
          onCancel={() => setAsking(false)} onConfirm={() => void leave()} />
      )}
    </div>
  )
}
```

`DangerZone` (solo owners):

```tsx
function DangerZone({ workspaceId, name }: { workspaceId: string; name: string }) {
  const { refresh, goHome } = useSession()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)
  async function remove() {
    if (busyRef.current || typed !== name) return
    busyRef.current = true
    try {
      await client.deleteWorkspace(workspaceId)
      await refresh()
      goHome()
    } catch (err) {
      setError(message(err))
      busyRef.current = false
    }
  }
  return (
    <div className="settings-block danger-zone">
      <h2>Danger zone</h2>
      <button className="btn danger" type="button" onClick={() => setOpen(true)}>Delete project…</button>
      {open && (
        <Dialog label="Delete project" onClose={() => setOpen(false)}>
          <div className="modal-body admin-form">
            <h2>Delete {name}?</h2>
            <p>Tasks, chats and history of this project are deleted for everyone. This cannot be undone.</p>
            <label>
              Type the project name
              <input value={typed} onChange={(e) => setTyped(e.target.value)} />
            </label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="composer-row">
              <button className="btn" type="button" onClick={() => setOpen(false)}>Cancel</button>
              <button className="btn danger" type="button" disabled={typed !== name} onClick={() => void remove()}>Delete</button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}
```

`Settings` pasa `myRole={workspaceRole}`, `myId={currentUserId}` (de `useDomain`), y monta
`LeaveProject` siempre y `DangerZone` si `workspaceRole === 'owner'`, con `name` del meta de
la sesión (o `workspace.name`). Importar `Dialog`, `errorCode`.

- [ ] **Step 3: Team**

En `Team.tsx`, el efecto que carga roles: `client.listWorkspaceMembers(workspace.id)` en vez
de `client.listMembers(orgId)` (y sacar `orgId` del destructuring si queda sin uso).

- [ ] **Step 4: grupos**

En `GroupMembersDialog`, si `isOwner` y hay otros miembros, antes de "Leave group":

```tsx
        {isOwner && channel.participantIds.length > 1 && (
          <div className="composer-row">
            <label>
              New owner
              <select value={heir} onChange={(e) => setHeir(e.target.value)}>
                {channel.participantIds.filter((id) => id !== currentUserId).map((id) => {
                  const m = index.membersById.get(id)
                  return <option key={id} value={id}>{m ? displayName(m) : id}</option>
                })}
              </select>
            </label>
            <button className="btn" type="button" disabled={!heir}
              onClick={() => dispatch({ type: 'transfer-group', threadId: channel.id, memberId: heir })}>
              Transfer
            </button>
          </div>
        )}
        {isOwner && (
          <div className="composer-row">
            <span />
            {confirmDelete ? (
              <button className="btn danger" type="button"
                onClick={() => { dispatch({ type: 'delete-group', threadId: channel.id }); onClose() }}>
                Delete group
              </button>
            ) : (
              <button className="btn" type="button" onClick={() => setConfirmDelete(true)}>Delete group…</button>
            )}
          </div>
        )}
```

con `const [heir, setHeir] = useState(channel.participantIds.find((id) => id !== currentUserId) ?? '')`
y `const [confirmDelete, setConfirmDelete] = useState(false)`. Cuando `confirmDelete` está
activo, mostrar arriba del botón `<p>Delete {channel.title} and its messages?</p>`.

`index.css`: `.btn.danger` si no existe (borde y texto `var(--danger)`), `.danger-zone`
(borde superior `var(--line)` y margen).

- [ ] **Step 5: correr**

Run: `cd frontend && npx tsc -b && npm run lint && npx vitest run`
Expected: PASS.

- [ ] **Step 6: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): administrar miembros, salir y borrar proyectos, transferir y borrar grupos (fase 10b)"
```

---

### Task 7: docs, verificación completa y app

**Files:**
- Modify: `docs/ROADMAP.md`, `docs/PENDIENTES.md`

- [ ] **Step 1: docs**

`docs/ROADMAP.md`, debajo de la nota "✅ Hecha (10a)" de la fase 10, agregar "✅ Hecha (10b).
Roles y bajas de miembros, salir y borrar proyectos, transferir y borrar grupos; nadie puede
ascenderse a owner de un grupo; la lista de miembros y agentes de la org es solo para sus
admins."

`docs/PENDIENTES.md`: marcar `[x]` "Transferir y borrar grupos (fase 10b)", la línea "Fase
10b" del bloque de la fase 10 y "Privacidad de la org personal", con "resuelto en fase 10b".
Agregar el bloque "Anotados al cerrar la fase 10b" con los menores de la revisión final.

- [ ] **Step 2: verificación completa**

```bash
cd server && go vet ./... && go test ./... && set -a && source ../.env && set +a && TEAMUP_TEST_DB_URL="$TEAMUP_DB_URL" go test ./...
cd ../desktop && go vet ./... && go test ./...
cd ../frontend && npx tsc -b && npm run lint && npx vitest run
```

Expected: todo PASS.

- [ ] **Step 3: app**

Reiniciar el server, `desktop/scripts/build-frontend.sh`, relanzar la desktop. Prueba manual:
en Settings cambiar el rol de alguien (si hay una segunda cuenta), crear un proyecto de
prueba y borrarlo escribiendo su nombre, crear un grupo y transferirlo/borrarlo.

- [ ] **Step 4: commit**

```bash
git add docs
git commit -m "docs: roadmap y pendientes con la fase 10b hecha"
```

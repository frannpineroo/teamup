# Proyectos, Inicio y Configuración (fase 10) — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que la app abra en una pantalla de Inicio de proyectos, que se puedan crear,
abrir y cambiar proyectos desde la app, invitar gente a un proyecto concreto y administrarlo
desde Configuración, sin mostrar nunca la org.

**Architecture:** el server suma endpoints de proyecto (`/v1/workspaces`, invitaciones por
workspace) sobre una org personal oculta, con una migración para `invitations.workspace_id`.
El bridge suma métodos para crear y vincular proyectos sin proyecto activo, leer el `origin`
de una carpeta y compararlo con los proyectos de la sesión. El frontend separa la sesión
(`SessionProvider`, con dos pantallas: Inicio o un proyecto) del proyecto
(`WorkspaceProvider` con `key` = id del proyecto).

**Tech Stack:** Go 1.27 (chi, pgx, goose, go-git), Wails v3, SQLite (modernc); React 19,
Vitest, Testing Library.

**Spec:** [`docs/superpowers/specs/2026-10-01-configuracion-design.md`](../specs/2026-10-01-configuracion-design.md)

## Global Constraints

- Rama `fase-10-configuracion`. Un commit local por tarea. No push, no merge.
- UI en inglés y diciendo "project"/"projects"; nunca "workspace" ni "organization" en un
  texto visible. Código, API y tablas siguen diciendo `workspace`.
- Docs en español; comentarios de código en inglés.
- `store.Store` cambia en memstore y pgstore a la vez; ambos pasan `storetest`.
- Nueva migración `server/migrations/00007_workspace_invitations.sql`; no se edita ninguna
  migración anterior.
- Validación de proyecto: `name` recortado, 1–100 bytes; `repoUrl` recortado, ≤ 500, vacío →
  null; `defaultBranch` recortado, 1–200, sin espacios, por defecto `main`.
- Permisos de proyecto: "admin del proyecto" = rol `owner` o `admin` en
  `workspace_memberships`. Workspace inexistente → `404 not_found`; no miembro →
  `403 forbidden`; miembro sin permiso → `403 forbidden`.
- Invitación: TTL 7 días, token una sola vez, unique pendiente por `(workspace_id, email)`
  sin aceptar ni revocar.
- Métodos exportados de `bridge.Bridge` = métodos de Wails: la lista de
  `TestMethodSetMatchesBridgeApi` y `shell.Methods` cambian juntas.
- Al final de la fase: reconstruir el frontend y relanzar la desktop.

## Review Focus

- **URL de repo escrita de otra forma** (`git@github.com:A/B.git` vs `https://github.com/a/b`):
  el proyecto se encuentra igual. Test en la tarea 3 (tabla de `NormalizeRepoURL` y
  `InspectFolder` con `matches`).
- **Aceptar una invitación siendo ya miembro con rol más alto**: el rol no baja. Test en la
  tarea 2.
- **Cambiar de proyecto con terminales vivas**: pide confirmación; cancelar deja todo como
  estaba. Test en la tarea 5.
- **El proyecto abierto deja de ser accesible** (`forbidden`/`not_found` en el snapshot):
  vuelve a Inicio con aviso, sin pantalla de error. Test en la tarea 5.
- **Doble clic en Create / Open folder / Join**: una sola llamada. Test en la tarea 6.

---

### Task 1: server — specs, migración y store

**Files:**
- Modify: `shared/api.md`, `shared/entities.md`, `docs/superpowers/specs/2026-10-01-configuracion-design.md`
- Create: `server/migrations/00007_workspace_invitations.sql`
- Modify: `server/internal/domain/entities.go` (Invitation)
- Modify: `server/internal/store/store.go`, `server/internal/store/memstore/memstore.go`, `server/internal/store/pgstore/pgstore.go`
- Modify: `server/internal/seed/seed.go`
- Test: `server/internal/store/storetest/storetest.go`, `server/internal/store/pgstore/pgstore_test.go`

**Interfaces:**
- Produces (Go, `store`):
  ```go
  type NewProject struct {
      Org       *domain.Organization // non-nil: created in the same transaction, OwnerID as its owner
      Workspace domain.Workspace
      OwnerID   string
      At        time.Time
  }
  CreateProject(ctx context.Context, p NewProject) error
  UpdateWorkspace(ctx context.Context, w *domain.Workspace) error
  ListWorkspaceMembers(ctx context.Context, workspaceID string) ([]OrgMember, error)
  GetInvitation(ctx context.Context, id string) (*domain.Invitation, error)
  GetPendingInvitation(ctx context.Context, workspaceID, email string) (*domain.Invitation, error) // signature changes
  ListPendingInvitations(ctx context.Context, workspaceID string) ([]domain.Invitation, error)
  ```
- Produces (Go, `domain.Invitation`): campos nuevos `WorkspaceID string` (`json:"workspaceId"`,
  `""` en las aceptadas antes de la 00007) y `RevokedAt *time.Time` (`json:"revokedAt"`).

- [ ] **Step 1: ajustes de la spec de la fase**

En `docs/superpowers/specs/2026-10-01-configuracion-design.md`:

1. En "Backend", después de `PATCH /v1/workspaces/{id}`, agregar:

   ```markdown
   ### `GET /v1/workspaces/{id}/members`

   Requiere ser miembro del proyecto. Responde
   `{ "members": [ { "user": {...}, "role": "owner" } ] }` con el rol de cada uno **en el
   proyecto**, ordenado por id de usuario. Lo usa la sección Members de Configuración: el
   snapshot no trae membresías.
   ```
2. En `PATCH /v1/workspaces/{id}` reemplazar "`403 forbidden` si no; `404 not_found` si no es
   miembro" por "`404 not_found` si el proyecto no existe; `403 forbidden` si no es miembro o
   no es admin (igual que el snapshot)". Aplicar la misma regla en las tres rutas de
   invitaciones por proyecto.
3. En la tabla del bridge agregar la fila
   `| listWorkspaceMembers(workspaceId) | ListWorkspaceMembers(workspaceID) | GET …/members |`
   y en `recentWorkspaces()` agregar `displayPath` (la ruta con `~` en lugar del home) a cada
   fila.
4. En "Cambios en las specs normativas" agregar `GET /v1/workspaces/{id}/members`.

- [ ] **Step 2: specs normativas**

`shared/api.md`, sección "Identity and tenancy":

- borrar `### POST /v1/orgs/{orgId}/invitations` y su párrafo;
- reemplazar `### POST /v1/invitations/accept` por el texto de la spec de la fase
  (respuesta `{ "workspace": {...} }`, idempotente para la misma persona, `409` para otra,
  suma a org y workspace sin bajar roles);
- agregar una sección `## Projects` antes de `## Workspace data` con
  `POST /v1/workspaces`, `PATCH /v1/workspaces/{id}`, `GET /v1/workspaces/{id}/members`,
  `POST|GET /v1/workspaces/{id}/invitations` y
  `DELETE /v1/workspaces/{id}/invitations/{invitationId}`, copiando de la spec de la fase
  cuerpos, validaciones, permisos y respuestas, más un párrafo "Personal org" con la regla
  (org más antigua donde la persona es `owner`; si no hay, se crea con su nombre o la parte
  local del email). Los textos se copian de la spec, no se inventan reglas nuevas.

`shared/entities.md`:

- en `### invitations` agregar las filas
  `| workspace_id | text fk -> workspaces.id null | cascade; null only on invitations accepted before migration 00007 |`
  y `| revoked_at | timestamptz null | |`, y cambiar la línea de constraints por
  `Constraints: unique (workspace_id, email) where accepted_at is null and revoked_at is null.
  An invitation is to a workspace (shown as a "project" in the UI); accepting it adds the
  user to the workspace and, when missing, to its org.`
- en `### device_workspaces` agregar la fila
  `| last_opened_at | text null | RFC 3339; set when the project is opened or linked on this device, orders Recent on Home |`
- en `## Workspaces`, antes de `### workspaces`, agregar:
  `The UI calls a workspace a **project** and never shows the org: each user's projects
  live in their personal org (see shared/api.md, Projects).`

- [ ] **Step 3: test de la migración (falla)**

En `server/internal/store/pgstore/pgstore_test.go`, en `TestMigrationsUpAndDown` el número de
tablas no cambia (28). Agregar al final del archivo:

```go
func TestMigrationScopesInvitationsToWorkspaces(t *testing.T) {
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
	if _, err := p.UpTo(ctx, 6); err != nil {
		t.Fatalf("up to 6: %v", err)
	}
	for _, q := range []string{
		`insert into users (id, email, name, initials) values ('u1', 'a@example.test', 'A', 'A')`,
		`insert into organizations (id, name, slug) values ('org-a', 'A', 'a')`,
		`insert into invitations (id, org_id, email, role, token_hash, invited_by, expires_at)
		 values ('inv-pending', 'org-a', 'p@example.test', 'member', 'h1', 'u1', now() + interval '1 day')`,
		`insert into invitations (id, org_id, email, role, token_hash, invited_by, expires_at, accepted_at, accepted_by)
		 values ('inv-accepted', 'org-a', 'q@example.test', 'member', 'h2', 'u1', now(), now(), 'u1')`,
	} {
		if _, err := db.ExecContext(ctx, q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up: %v", err)
	}
	var ids []string
	rows, err := db.QueryContext(ctx, `select id from invitations where workspace_id is null and revoked_at is null order by id`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	_ = rows.Close()
	if len(ids) != 1 || ids[0] != "inv-accepted" {
		t.Fatalf("invitations after 00007 = %v, want only the accepted one", ids)
	}
	if _, err := p.DownTo(ctx, 6); err != nil {
		t.Fatalf("down to 6: %v", err)
	}
}
```

Run: `cd server && set -a && source ../.env && set +a && TEAMUP_TEST_DB_URL="$TEAMUP_DB_URL" go test ./internal/store/pgstore -run TestMigrationScopes -v`
Expected: FAIL (`up to 6` corre, pero `workspace_id` no existe).

- [ ] **Step 4: la migración**

`server/migrations/00007_workspace_invitations.sql`:

```sql
-- Invitations belong to a workspace (a "project" in the UI): accepting one adds the user
-- to that workspace. Pending invitations from before this migration have no workspace and
-- are dropped; accepted ones stay as history with a null workspace_id.
-- See shared/entities.md (invitations).

-- +goose Up
delete from invitations where accepted_at is null;
alter table invitations add column workspace_id text references workspaces (id) on delete cascade;
alter table invitations add column revoked_at timestamptz;
drop index invitations_pending_org_email_key;
create unique index invitations_pending_workspace_email_key on invitations (workspace_id, email)
  where accepted_at is null and revoked_at is null;
create index invitations_workspace_id_idx on invitations (workspace_id);

-- +goose Down
delete from invitations where accepted_at is null;
drop index invitations_workspace_id_idx;
drop index invitations_pending_workspace_email_key;
alter table invitations drop column revoked_at;
alter table invitations drop column workspace_id;
create unique index invitations_pending_org_email_key on invitations (org_id, email) where accepted_at is null;
```

Run: el mismo comando del step 3. Expected: PASS.

- [ ] **Step 5: tests del store (fallan)**

En `server/internal/store/storetest/storetest.go`, registrar en `Run`, después de
`"invitations"`:

```go
	t.Run("projects", func(t *testing.T) { testProjects(t, open(t)) })
```

Reemplazar `testInvitations` entero por:

```go
func testInvitations(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkOrg(t, s, "o1", domain.LicenseStandard)
	mkWorkspace(t, s, "w1", "o1")
	mkWorkspace(t, s, "w2", "o1")
	n := now()
	mk := func(id, ws, email, hash string, created time.Time) *domain.Invitation {
		return &domain.Invitation{ID: id, OrgID: "o1", WorkspaceID: ws, Email: email, Role: domain.RoleMember, TokenHash: hash,
			InvitedBy: "u1", ExpiresAt: n.Add(7 * 24 * time.Hour), CreatedAt: created}
	}
	must(t, s.CreateInvitation(ctx, mk("inv1", "w1", "bob@example.com", "t1", n)))
	wantErr(t, s.CreateInvitation(ctx, mk("inv2", "w1", "bob@example.com", "t2", n)), store.ErrConflict)
	// The same email can be pending in another workspace of the same org.
	must(t, s.CreateInvitation(ctx, mk("inv2", "w2", "bob@example.com", "t2", n)))
	must(t, s.CreateInvitation(ctx, mk("inv3", "w1", "ann@example.com", "t3", n.Add(time.Second))))

	pending, err := s.GetPendingInvitation(ctx, "w1", "BOB@example.com")
	must(t, err)
	if pending.ID != "inv1" || pending.WorkspaceID != "w1" {
		t.Fatalf("GetPendingInvitation = %+v", pending)
	}
	list, err := s.ListPendingInvitations(ctx, "w1")
	must(t, err)
	if len(list) != 2 || list[0].ID != "inv3" || list[1].ID != "inv1" {
		t.Fatalf("ListPendingInvitations = %+v", list)
	}

	byToken, err := s.GetInvitationByTokenHash(ctx, "t1")
	must(t, err)
	byToken.AcceptedAt = &n
	byToken.AcceptedBy = domain.Ptr("u1")
	must(t, s.UpdateInvitation(ctx, byToken))
	_, err = s.GetPendingInvitation(ctx, "w1", "bob@example.com")
	wantErr(t, err, store.ErrNotFound)
	must(t, s.CreateInvitation(ctx, mk("inv4", "w1", "bob@example.com", "t4", n)))

	revoked, err := s.GetInvitation(ctx, "inv3")
	must(t, err)
	revoked.RevokedAt = &n
	must(t, s.UpdateInvitation(ctx, revoked))
	got, err := s.GetInvitation(ctx, "inv3")
	must(t, err)
	if got.RevokedAt == nil {
		t.Fatalf("revoked_at not stored: %+v", got)
	}
	list, err = s.ListPendingInvitations(ctx, "w1")
	must(t, err)
	if len(list) != 1 || list[0].ID != "inv4" {
		t.Fatalf("pending after accept and revoke = %+v", list)
	}
	// A revoked invitation frees the email for a new one.
	must(t, s.CreateInvitation(ctx, mk("inv5", "w1", "ann@example.com", "t5", n)))
	_, err = s.GetInvitation(ctx, "missing")
	wantErr(t, err, store.ErrNotFound)
}

func testProjects(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkUser(t, s, "u2")
	n := now()
	org := &domain.Organization{ID: "o1", Name: "Ana", Slug: "ana", LicenseKind: domain.LicenseStandard, CreatedAt: n, UpdatedAt: n}
	ws := domain.Workspace{ID: "w1", OrgID: "o1", Name: "Shop", RepoURL: domain.Ptr("https://github.com/a/shop"),
		DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}
	must(t, s.CreateProject(ctx, store.NewProject{Org: org, Workspace: ws, OwnerID: "u1", At: n}))

	om, err := s.GetOrgMembership(ctx, "o1", "u1")
	must(t, err)
	wm, err := s.GetWorkspaceMembership(ctx, "w1", "u1")
	must(t, err)
	if om.Role != domain.RoleOwner || wm.Role != domain.RoleOwner {
		t.Fatalf("roles: org %s workspace %s", om.Role, wm.Role)
	}
	snap, err := s.Snapshot(ctx, "w1", "u1")
	must(t, err)
	if len(snap.Threads) != 1 || snap.Threads[0].ID != domain.GeneralThreadID("w1") ||
		domain.Deref(snap.Threads[0].Title) != "General" || snap.Threads[0].CreatedBy != "u1" ||
		snap.Threads[0].Visibility != domain.VisibilityTeam {
		t.Fatalf("general = %+v", snap.Threads)
	}

	// A second project in the existing org: Org is nil.
	ws2 := domain.Workspace{ID: "w2", OrgID: "o1", Name: "Docs", DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}
	must(t, s.CreateProject(ctx, store.NewProject{Workspace: ws2, OwnerID: "u1", At: n}))
	// A taken slug fails whole: no workspace is left behind.
	clash := &domain.Organization{ID: "o2", Name: "Ana", Slug: "ana", LicenseKind: domain.LicenseStandard, CreatedAt: n, UpdatedAt: n}
	ws3 := domain.Workspace{ID: "w3", OrgID: "o2", Name: "X", DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}
	wantErr(t, s.CreateProject(ctx, store.NewProject{Org: clash, Workspace: ws3, OwnerID: "u2", At: n}), store.ErrConflict)
	_, err = s.GetWorkspace(ctx, "w3")
	wantErr(t, err, store.ErrNotFound)

	ws2.Name = "Handbook"
	ws2.RepoURL = domain.Ptr("git@github.com:a/docs.git")
	ws2.DefaultBranch = "trunk"
	must(t, s.UpdateWorkspace(ctx, &ws2))
	got, err := s.GetWorkspace(ctx, "w2")
	must(t, err)
	if got.Name != "Handbook" || domain.Deref(got.RepoURL) != "git@github.com:a/docs.git" || got.DefaultBranch != "trunk" {
		t.Fatalf("UpdateWorkspace = %+v", got)
	}
	wantErr(t, s.UpdateWorkspace(ctx, &domain.Workspace{ID: "missing", Name: "x", DefaultBranch: "main"}), store.ErrNotFound)

	must(t, s.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: "w1", UserID: "u2", Role: domain.RoleMember, CreatedAt: n}))
	members, err := s.ListWorkspaceMembers(ctx, "w1")
	must(t, err)
	if len(members) != 2 || members[0].User.ID != "u1" || members[0].Role != domain.RoleOwner || members[1].Role != domain.RoleMember {
		t.Fatalf("ListWorkspaceMembers = %+v", members)
	}
	_, err = s.ListWorkspaceMembers(ctx, "missing")
	wantErr(t, err, store.ErrNotFound)
}
```

Run: `cd server && go test ./internal/store/...`
Expected: FAIL de compilación (`CreateProject`, `WorkspaceID`, … no existen).

- [ ] **Step 6: dominio e interfaz**

`server/internal/domain/entities.go`, `Invitation`:

```go
type Invitation struct {
	ID          string     `json:"id"`
	OrgID       string     `json:"orgId"`
	WorkspaceID string     `json:"workspaceId"` // "" only on invitations accepted before migration 00007
	Email       string     `json:"email"`
	Role        OrgRole    `json:"role"`
	TokenHash   string     `json:"-"`
	InvitedBy   string     `json:"invitedBy"`
	ExpiresAt   time.Time  `json:"expiresAt"`
	AcceptedAt  *time.Time `json:"acceptedAt"`
	AcceptedBy  *string    `json:"acceptedBy"`
	RevokedAt   *time.Time `json:"revokedAt"`
	CreatedAt   time.Time  `json:"createdAt"`
}
```

`server/internal/store/store.go`: después de `WorkspaceWithRole` agregar `NewProject` (ver
Interfaces). En el bloque `invitations` dejar:

```go
	CreateInvitation(ctx context.Context, inv *domain.Invitation) error
	GetInvitation(ctx context.Context, id string) (*domain.Invitation, error)
	GetInvitationByTokenHash(ctx context.Context, hash string) (*domain.Invitation, error)
	// GetPendingInvitation is the invitation for email to workspaceID that is neither
	// accepted nor revoked, expired or not.
	GetPendingInvitation(ctx context.Context, workspaceID, email string) (*domain.Invitation, error)
	// ListPendingInvitations lists those for workspaceID, newest first.
	ListPendingInvitations(ctx context.Context, workspaceID string) ([]domain.Invitation, error)
	UpdateInvitation(ctx context.Context, inv *domain.Invitation) error
```

En el bloque `workspaces` agregar:

```go
	// CreateProject creates, in one transaction, p.Org (when non-nil, with p.OwnerID as its
	// owner), the workspace, p.OwnerID's owner membership and the General channel.
	CreateProject(ctx context.Context, p NewProject) error
	// UpdateWorkspace stores name, repo_url, default_branch and updated_at.
	UpdateWorkspace(ctx context.Context, w *domain.Workspace) error
	// ListWorkspaceMembers returns the workspace's members with their workspace role,
	// ordered by user id. ErrNotFound when the workspace does not exist.
	ListWorkspaceMembers(ctx context.Context, workspaceID string) ([]OrgMember, error)
```

- [ ] **Step 7: memstore**

En `server/internal/store/memstore/memstore.go`, reemplazar `CreateInvitation` y
`GetPendingInvitation`, y agregar `GetInvitation` y `ListPendingInvitations`:

```go
func pendingInvitation(inv *domain.Invitation) bool {
	return inv.AcceptedAt == nil && inv.RevokedAt == nil
}

func (s *Store) CreateInvitation(_ context.Context, inv *domain.Invitation) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, existing := range s.invitations {
		if existing.TokenHash == inv.TokenHash {
			return fmt.Errorf("create invitation: token taken: %w", store.ErrConflict)
		}
		// unique (workspace_id, email) where accepted_at is null and revoked_at is null
		if existing.WorkspaceID == inv.WorkspaceID && strings.EqualFold(existing.Email, inv.Email) && pendingInvitation(existing) {
			return fmt.Errorf("create invitation for %q: already pending: %w", inv.Email, store.ErrConflict)
		}
	}
	if inv.WorkspaceID != "" {
		if _, ok := s.workspaces[inv.WorkspaceID]; !ok {
			return fmt.Errorf("create invitation: workspace %q: %w", inv.WorkspaceID, store.ErrNotFound)
		}
	}
	c := clone(inv)
	c.Email = strings.ToLower(c.Email)
	s.invitations[inv.ID] = c
	return nil
}

func (s *Store) GetInvitation(_ context.Context, id string) (*domain.Invitation, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	inv, ok := s.invitations[id]
	if !ok {
		return nil, fmt.Errorf("invitation %q: %w", id, store.ErrNotFound)
	}
	return clone(inv), nil
}

func (s *Store) GetPendingInvitation(_ context.Context, workspaceID, email string) (*domain.Invitation, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, inv := range s.invitations {
		if inv.WorkspaceID == workspaceID && strings.EqualFold(inv.Email, email) && pendingInvitation(inv) {
			return clone(inv), nil
		}
	}
	return nil, fmt.Errorf("pending invitation for %q: %w", email, store.ErrNotFound)
}

func (s *Store) ListPendingInvitations(_ context.Context, workspaceID string) ([]domain.Invitation, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []domain.Invitation{}
	for _, inv := range s.invitations {
		if inv.WorkspaceID == workspaceID && pendingInvitation(inv) {
			out = append(out, *clone(inv))
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.After(out[j].CreatedAt) || (out[i].CreatedAt.Equal(out[j].CreatedAt) && out[i].ID > out[j].ID)
	})
	return out, nil
}
```

En el bloque de workspaces agregar:

```go
func (s *Store) CreateProject(_ context.Context, p store.NewProject) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	w := p.Workspace
	if _, exists := s.workspaces[w.ID]; exists {
		return fmt.Errorf("create project %q: %w", w.ID, store.ErrConflict)
	}
	if _, ok := s.users[p.OwnerID]; !ok {
		return fmt.Errorf("create project: user %q: %w", p.OwnerID, store.ErrNotFound)
	}
	if p.Org != nil {
		for _, o := range s.orgs {
			if o.ID == p.Org.ID || o.Slug == p.Org.Slug {
				return fmt.Errorf("create project: org %q: %w", p.Org.Slug, store.ErrConflict)
			}
		}
		s.orgs[p.Org.ID] = clone(p.Org)
		s.orgMembers[p.Org.ID] = map[string]*domain.OrgMembership{
			p.OwnerID: {OrgID: p.Org.ID, UserID: p.OwnerID, Role: domain.RoleOwner, CreatedAt: p.At},
		}
	} else if _, ok := s.orgs[w.OrgID]; !ok {
		return fmt.Errorf("create project: org %q: %w", w.OrgID, store.ErrNotFound)
	}
	s.workspaces[w.ID] = clone(&w)
	s.wsMembers[w.ID] = map[string]*domain.WorkspaceMembership{
		p.OwnerID: {WorkspaceID: w.ID, UserID: p.OwnerID, Role: domain.RoleOwner, CreatedAt: p.At},
	}
	title := "General"
	id := domain.GeneralThreadID(w.ID)
	s.bucket(w.ID).threads[id] = &domain.Thread{ID: id, WorkspaceID: w.ID, Kind: domain.ThreadProject, Title: &title,
		Visibility: domain.VisibilityTeam, CreatedBy: p.OwnerID, CreatedAt: p.At, UpdatedAt: p.At}
	return nil
}

func (s *Store) UpdateWorkspace(_ context.Context, w *domain.Workspace) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.workspaces[w.ID]
	if !ok {
		return fmt.Errorf("update workspace %q: %w", w.ID, store.ErrNotFound)
	}
	next := clone(cur)
	next.Name, next.RepoURL, next.DefaultBranch, next.UpdatedAt = w.Name, w.RepoURL, w.DefaultBranch, w.UpdatedAt
	s.workspaces[w.ID] = next
	return nil
}

func (s *Store) ListWorkspaceMembers(_ context.Context, workspaceID string) ([]store.OrgMember, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if _, ok := s.workspaces[workspaceID]; !ok {
		return nil, fmt.Errorf("list workspace members %q: %w", workspaceID, store.ErrNotFound)
	}
	out := []store.OrgMember{}
	for userID, m := range s.wsMembers[workspaceID] {
		if u, ok := s.users[userID]; ok {
			out = append(out, store.OrgMember{User: *u, Role: m.Role})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].User.ID < out[j].User.ID })
	return out, nil
}
```

Si `bucket` toma el lock por su cuenta, usar el mapa interno igual que `CreateWorkspace` (que
llama a `s.bucket(w.ID)` con el lock tomado: mismo patrón).

- [ ] **Step 8: pgstore**

En `server/internal/store/pgstore/pgstore.go`, reemplazar el bloque de invitaciones:

```go
const invitationCols = `id, org_id, workspace_id, email, role, token_hash, invited_by, expires_at, accepted_at,
	accepted_by, revoked_at, created_at`

func scanInvitation(r scanner) (*domain.Invitation, error) {
	var inv domain.Invitation
	var workspaceID *string
	err := r.Scan(&inv.ID, &inv.OrgID, &workspaceID, &inv.Email, &inv.Role, &inv.TokenHash, &inv.InvitedBy,
		&inv.ExpiresAt, &inv.AcceptedAt, &inv.AcceptedBy, &inv.RevokedAt, &inv.CreatedAt)
	inv.WorkspaceID = domain.Deref(workspaceID)
	return &inv, err
}

func (s *Store) CreateInvitation(ctx context.Context, inv *domain.Invitation) error {
	inv.Email = strings.ToLower(inv.Email)
	_, err := s.pool.Exec(ctx, `insert into invitations (`+invitationCols+`)
		values ($1, $2, nullif($3, ''), $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
		inv.ID, inv.OrgID, inv.WorkspaceID, inv.Email, inv.Role, inv.TokenHash, inv.InvitedBy,
		inv.ExpiresAt, inv.AcceptedAt, inv.AcceptedBy, inv.RevokedAt, inv.CreatedAt)
	return wrap(err, "create invitation for %q", inv.Email)
}

func (s *Store) GetInvitation(ctx context.Context, id string) (*domain.Invitation, error) {
	inv, err := scanInvitation(s.pool.QueryRow(ctx, `select `+invitationCols+` from invitations where id = $1`, id))
	if err != nil {
		return nil, wrap(err, "invitation %q", id)
	}
	return inv, nil
}

func (s *Store) GetInvitationByTokenHash(ctx context.Context, hash string) (*domain.Invitation, error) {
	inv, err := scanInvitation(s.pool.QueryRow(ctx, `select `+invitationCols+` from invitations where token_hash = $1`, hash))
	if err != nil {
		return nil, wrap(err, "invitation by token")
	}
	return inv, nil
}

func (s *Store) GetPendingInvitation(ctx context.Context, workspaceID, email string) (*domain.Invitation, error) {
	inv, err := scanInvitation(s.pool.QueryRow(ctx, `select `+invitationCols+` from invitations
		where workspace_id = $1 and email = lower($2) and accepted_at is null and revoked_at is null`, workspaceID, email))
	if err != nil {
		return nil, wrap(err, "pending invitation for %q", email)
	}
	return inv, nil
}

func (s *Store) ListPendingInvitations(ctx context.Context, workspaceID string) ([]domain.Invitation, error) {
	rows, err := s.pool.Query(ctx, `select `+invitationCols+` from invitations
		where workspace_id = $1 and accepted_at is null and revoked_at is null
		order by created_at desc, id desc`, workspaceID)
	if err != nil {
		return nil, wrap(err, "list invitations %q", workspaceID)
	}
	out, err := collect(rows, scanInvitation)
	return out, wrap(err, "list invitations %q", workspaceID)
}

func (s *Store) UpdateInvitation(ctx context.Context, inv *domain.Invitation) error {
	inv.Email = strings.ToLower(inv.Email)
	tag, err := s.pool.Exec(ctx, `update invitations set email = $2, role = $3, token_hash = $4,
		expires_at = $5, accepted_at = $6, accepted_by = $7, revoked_at = $8 where id = $1`,
		inv.ID, inv.Email, inv.Role, inv.TokenHash, inv.ExpiresAt, inv.AcceptedAt, inv.AcceptedBy, inv.RevokedAt)
	return affected(tag, err, "update invitation %q", inv.ID)
}
```

`collect` devuelve `[]T` a partir de una función que devuelve `*T` (ver su uso en
`ListOrgsForUser`); si su firma devuelve punteros, ajustar a `[]domain.Invitation` con el
mismo patrón que `ListAgents`.

En el bloque de workspaces agregar (`threadCols` está en `tx.go`, mismo paquete):

```go
func (s *Store) CreateProject(ctx context.Context, p store.NewProject) error {
	w := p.Workspace
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if o := p.Org; o != nil {
			if _, err := tx.Exec(ctx, `insert into organizations (`+orgCols+`) values ($1, $2, $3, $4, $5, $6)`,
				o.ID, o.Name, o.Slug, o.LicenseKind, o.CreatedAt, o.UpdatedAt); err != nil {
				return wrap(err, "create project: org %q", o.Slug)
			}
			if _, err := tx.Exec(ctx, `insert into org_memberships (org_id, user_id, role, created_at) values ($1, $2, 'owner', $3)`,
				o.ID, p.OwnerID, p.At); err != nil {
				return wrap(err, "create project: org owner")
			}
		}
		if _, err := tx.Exec(ctx, `insert into workspaces (`+workspaceCols+`) values ($1, $2, $3, $4, $5, $6, $7)`,
			w.ID, w.OrgID, w.Name, w.RepoURL, w.DefaultBranch, w.CreatedAt, w.UpdatedAt); err != nil {
			return wrap(err, "create project %q", w.ID)
		}
		if _, err := tx.Exec(ctx, `insert into workspace_memberships (workspace_id, user_id, role, created_at) values ($1, $2, 'owner', $3)`,
			w.ID, p.OwnerID, p.At); err != nil {
			return wrap(err, "create project: owner")
		}
		_, err := tx.Exec(ctx, `insert into threads (`+threadCols+`) values ($1, $2, 'project', null, 'General', 'team', $3, $4, $4)`,
			domain.GeneralThreadID(w.ID), w.ID, p.OwnerID, p.At)
		return wrap(err, "create project: general")
	})
}

func (s *Store) UpdateWorkspace(ctx context.Context, w *domain.Workspace) error {
	tag, err := s.pool.Exec(ctx, `update workspaces set name = $2, repo_url = $3, default_branch = $4, updated_at = $5
		where id = $1`, w.ID, w.Name, w.RepoURL, w.DefaultBranch, w.UpdatedAt)
	return affected(tag, err, "update workspace %q", w.ID)
}

func (s *Store) ListWorkspaceMembers(ctx context.Context, workspaceID string) ([]store.OrgMember, error) {
	if _, err := s.GetWorkspace(ctx, workspaceID); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `select `+prefixed("u", userCols)+`, m.role
		from workspace_memberships m join users u on u.id = m.user_id
		where m.workspace_id = $1 order by u.id`, workspaceID)
	if err != nil {
		return nil, wrap(err, "list workspace members %q", workspaceID)
	}
	out, err := collect(rows, func(r scanner) (*store.OrgMember, error) {
		var m store.OrgMember
		u := &m.User
		err := r.Scan(&u.ID, &u.Email, &u.Name, &u.Initials, &u.Title, &u.AvatarURL, &u.CreatedAt, &u.UpdatedAt, &m.Role)
		return &m, err
	})
	return out, wrap(err, "list workspace members %q", workspaceID)
}
```

`userCols` es la constante que usa `ListOrgMembers`; si se llama distinto, usar la misma que
ella. El orden de columnas de `threadCols` es `id, workspace_id, kind, subject_id, title,
visibility, created_by, created_at, updated_at` (ver `PutThread`).

- [ ] **Step 9: el seed usa `CreateProject`**

En `server/internal/seed/seed.go`, reemplazar el bloque que crea el workspace por:

```go
	if _, err := s.GetWorkspace(ctx, WorkspaceID); errors.Is(err, store.ErrNotFound) {
		if err := s.CreateProject(ctx, store.NewProject{OwnerID: ownerID, At: now, Workspace: domain.Workspace{
			ID: WorkspaceID, OrgID: OrgID, Name: WorkspaceName, DefaultBranch: "main", CreatedAt: now, UpdatedAt: now}}); err != nil {
			return fmt.Errorf("seed: workspace: %w", err)
		}
	} else if err != nil {
		return fmt.Errorf("seed: check workspace: %w", err)
	}
```

Borrar `ensureGeneral` y su llamada: `Run` termina con `return nil` después del loop de
`memberIDs`. Actualizar el comentario del paquete: el General lo crea `CreateProject`. Las
bases existentes ya tienen General por la migración 00006.

- [ ] **Step 10: correr todo el server**

Run: `cd server && go vet ./... && go test ./...` y con Postgres:
`set -a && source ../.env && set +a && TEAMUP_TEST_DB_URL="$TEAMUP_DB_URL" go test ./internal/store/... ./internal/seed/...`
Expected: PASS. Los handlers de invitación por org todavía compilan contra la firma vieja de
`GetPendingInvitation`: cambiar la llamada en `handleCreateInvitation` a
`GetPendingInvitation(ctx, "", email)` solo para que compile; la tarea 2 borra ese handler.

- [ ] **Step 11: commit**

```bash
git add shared docs/superpowers/specs server/migrations server/internal
git commit -m "feat(server): invitaciones por proyecto y CreateProject en el store (fase 10)"
```

---

### Task 2: server — endpoints de proyectos e invitaciones

**Files:**
- Create: `server/internal/api/projects.go`
- Modify: `server/internal/api/tenancy.go` (accept, borrar `handleCreateInvitation`, `slugAttempt`), `server/internal/api/server.go` (rutas)
- Test: `server/internal/api/projects_test.go`

**Interfaces:**
- Consumes: todo lo que produce la tarea 1.
- Produces (HTTP): `POST /v1/workspaces` → `201 workspaceDTO`; `PATCH /v1/workspaces/{id}` →
  `200 workspaceDTO`; `GET /v1/workspaces/{id}/members` → `{ members: [{ user, role }] }`;
  `POST /v1/workspaces/{id}/invitations` → `201 { invitation, token }`;
  `GET /v1/workspaces/{id}/invitations` → `{ invitations: [{ id, email, role, invitedBy, createdAt, expiresAt, expired }] }`;
  `DELETE /v1/workspaces/{id}/invitations/{invitationId}` → `204`;
  `POST /v1/invitations/accept` → `200 { workspace: workspaceDTO }`.

- [ ] **Step 1: tests (fallan)**

`server/internal/api/projects_test.go`:

```go
package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

// person creates a user that is not in any org or workspace.
func (h *harness) person(id string) string {
	h.t.Helper()
	n := time.Now().UTC()
	if err := h.store.CreateUser(ctx, &domain.User{ID: id, Email: id + "@example.com", Name: "Person " + id, Initials: "P",
		CreatedAt: n, UpdatedAt: n}); err != nil {
		h.t.Fatal(err)
	}
	return h.tokenFor(id)
}

func TestCreateWorkspaceMakesPersonalOrgAndGeneral(t *testing.T) {
	h := newHarness(t, false)
	tok := h.person("ana")
	res := h.expect(h.do("POST", "/v1/workspaces", tok, map[string]any{"name": "  Shop  ", "repoUrl": " https://github.com/a/shop "}), http.StatusCreated)
	id := str(res.body, "id")
	if str(res.body, "name") != "Shop" || str(res.body, "repoUrl") != "https://github.com/a/shop" ||
		str(res.body, "defaultBranch") != "main" || str(res.body, "role") != "owner" {
		t.Fatalf("created = %v", res.body)
	}
	orgID := str(res.body, "orgId")
	org, err := h.store.GetOrg(ctx, orgID)
	if err != nil || org.Name != "Person ana" {
		t.Fatalf("personal org = %+v, %v", org, err)
	}
	snap := h.expect(h.do("GET", "/v1/workspaces/"+id+"/snapshot", tok, nil), http.StatusOK)
	threads, _ := snap.body["threads"].([]any)
	if len(threads) != 1 {
		t.Fatalf("threads = %v", threads)
	}
	// The second project reuses the personal org.
	res2 := h.expect(h.do("POST", "/v1/workspaces", tok, map[string]any{"name": "Docs", "defaultBranch": "trunk"}), http.StatusCreated)
	if str(res2.body, "orgId") != orgID || str(res2.body, "defaultBranch") != "trunk" {
		t.Fatalf("second = %v", res2.body)
	}
}

func TestCreateWorkspaceUsesOwnedOrg(t *testing.T) {
	h := newHarness(t, false)
	res := h.expect(h.do("POST", "/v1/workspaces", h.tokenFor(testfixture.DefaultUserID), map[string]any{"name": "Extra"}), http.StatusCreated)
	if str(res.body, "orgId") != testfixture.OrgID {
		t.Fatalf("org = %s, want the seed org the user owns", str(res.body, "orgId"))
	}
}

func TestCreateWorkspaceValidation(t *testing.T) {
	h := newHarness(t, false)
	tok := h.person("ana")
	long := make([]byte, 101)
	for i := range long {
		long[i] = 'a'
	}
	for _, body := range []map[string]any{
		{"name": "   "},
		{"name": string(long)},
		{"name": "x", "defaultBranch": "has space"},
		{"name": "x", "defaultBranch": ""},
		{"name": "x", "repoUrl": string(make([]byte, 501))},
	} {
		res := h.expect(h.do("POST", "/v1/workspaces", tok, body), http.StatusBadRequest)
		if errorCode(res) != "bad_request" {
			t.Fatalf("%v: code %s", body, errorCode(res))
		}
	}
}

func TestUpdateWorkspacePermissions(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	path := "/v1/workspaces/" + testfixture.WorkspaceID
	res := h.expect(h.do("PATCH", path, owner, map[string]any{"name": "Renamed", "repoUrl": ""}), http.StatusOK)
	if str(res.body, "name") != "Renamed" || res.body["repoUrl"] != nil {
		t.Fatalf("patched = %v", res.body)
	}
	member := h.person("bob")
	if err := h.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: "bob",
		Role: domain.RoleMember, CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	h.expect(h.do("PATCH", path, member, map[string]any{"name": "Nope"}), http.StatusForbidden)
	h.expect(h.do("PATCH", path, h.person("eve"), map[string]any{"name": "Nope"}), http.StatusForbidden)
	h.expect(h.do("PATCH", "/v1/workspaces/missing", owner, map[string]any{"name": "Nope"}), http.StatusNotFound)
	members := h.expect(h.do("GET", path+"/members", member, nil), http.StatusOK)
	list, _ := members.body["members"].([]any)
	if len(list) != 2 {
		t.Fatalf("members = %v", members.body)
	}
}

func TestInvitationFlow(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	base := "/v1/workspaces/" + testfixture.WorkspaceID + "/invitations"
	res := h.expect(h.do("POST", base, owner, map[string]any{"email": "Bob@Example.com", "role": "admin"}), http.StatusCreated)
	token := str(res.body, "token")
	if token == "" || str(res.body, "invitation", "workspaceId") != testfixture.WorkspaceID {
		t.Fatalf("invite = %v", res.body)
	}
	h.expect(h.do("POST", base, owner, map[string]any{"email": "bob@example.com"}), http.StatusConflict)

	list := h.expect(h.do("GET", base, owner, nil), http.StatusOK)
	items, _ := list.body["invitations"].([]any)
	if len(items) != 1 {
		t.Fatalf("pending = %v", list.body)
	}
	if _, leaks := items[0].(map[string]any)["tokenHash"]; leaks {
		t.Fatal("token hash leaked")
	}

	bob := h.person("bob")
	h.expect(h.do("POST", "/v1/invitations/accept", h.person("eve"), map[string]any{"token": token}), http.StatusForbidden)
	acc := h.expect(h.do("POST", "/v1/invitations/accept", bob, map[string]any{"token": token}), http.StatusOK)
	if str(acc.body, "workspace", "id") != testfixture.WorkspaceID || str(acc.body, "workspace", "role") != "admin" {
		t.Fatalf("accept = %v", acc.body)
	}
	h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/snapshot", bob, nil), http.StatusOK)
	om, err := h.store.GetOrgMembership(ctx, testfixture.OrgID, "bob")
	if err != nil || om.Role != domain.RoleMember {
		t.Fatalf("org membership = %+v, %v", om, err)
	}
	// Accepting again is idempotent for the same person.
	h.expect(h.do("POST", "/v1/invitations/accept", bob, map[string]any{"token": token}), http.StatusOK)
	// Bob is in the project now: inviting him again conflicts.
	h.expect(h.do("POST", base, owner, map[string]any{"email": "bob@example.com"}), http.StatusConflict)
}

func TestInvitationAcceptedByOtherConflicts(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	base := "/v1/workspaces/" + testfixture.WorkspaceID + "/invitations"
	token := str(h.expect(h.do("POST", base, owner, map[string]any{"email": "bob@example.com"}), http.StatusCreated).body, "token")
	h.expect(h.do("POST", "/v1/invitations/accept", h.person("bob"), map[string]any{"token": token}), http.StatusOK)
	inv, err := h.store.GetInvitationByTokenHash(ctx, hashOf(token))
	if err != nil {
		t.Fatal(err)
	}
	other := "someone-else"
	inv.AcceptedBy = &other
	if err := h.store.UpdateInvitation(ctx, inv); err != nil {
		t.Fatal(err)
	}
	h.expect(h.do("POST", "/v1/invitations/accept", h.tokenFor("bob"), map[string]any{"token": token}), http.StatusConflict)
}

func TestInviteOrgMemberToAnotherProjectAndKeepHigherRole(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	second := h.expect(h.do("POST", "/v1/workspaces", owner, map[string]any{"name": "Second"}), http.StatusCreated)
	secondID := str(second.body, "id")
	// bob is an org admin and a project admin of the seed project.
	h.person("bob")
	n := time.Now()
	if err := h.store.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: testfixture.OrgID, UserID: "bob", Role: domain.RoleAdmin, CreatedAt: n}); err != nil {
		t.Fatal(err)
	}
	if err := h.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: "bob", Role: domain.RoleAdmin, CreatedAt: n}); err != nil {
		t.Fatal(err)
	}
	// Being in the org does not block an invitation to a project bob is not in.
	token := str(h.expect(h.do("POST", "/v1/workspaces/"+secondID+"/invitations", owner, map[string]any{"email": "bob@example.com", "role": "guest"}), http.StatusCreated).body, "token")
	h.expect(h.do("POST", "/v1/invitations/accept", h.tokenFor("bob"), map[string]any{"token": token}), http.StatusOK)
	om, _ := h.store.GetOrgMembership(ctx, testfixture.OrgID, "bob")
	if om.Role != domain.RoleAdmin {
		t.Fatalf("org role downgraded to %s", om.Role)
	}
	wm, _ := h.store.GetWorkspaceMembership(ctx, secondID, "bob")
	if wm.Role != domain.RoleGuest {
		t.Fatalf("project role = %s, want guest", wm.Role)
	}
}

func TestInvitationPermissionsRevokeAndExpiry(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	base := "/v1/workspaces/" + testfixture.WorkspaceID + "/invitations"
	h.person("adm")
	if err := h.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: "adm",
		Role: domain.RoleAdmin, CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	mem := h.person("mem")
	if err := h.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: "mem",
		Role: domain.RoleMember, CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	h.expect(h.do("POST", base, mem, map[string]any{"email": "x@example.com"}), http.StatusForbidden)
	h.expect(h.do("GET", base, mem, nil), http.StatusForbidden)
	h.expect(h.do("POST", base, h.tokenFor("adm"), map[string]any{"email": "x@example.com", "role": "owner"}), http.StatusForbidden)
	h.expect(h.do("POST", base, owner, map[string]any{"email": "x@example.com", "role": "boss"}), http.StatusBadRequest)
	h.expect(h.do("POST", base, owner, map[string]any{"email": "not-an-email"}), http.StatusBadRequest)

	created := h.expect(h.do("POST", base, owner, map[string]any{"email": "x@example.com"}), http.StatusCreated)
	invID := str(created.body, "invitation", "id")
	token := str(created.body, "token")
	h.expect(h.do("DELETE", base+"/"+invID, mem, nil), http.StatusForbidden)
	h.expect(h.do("DELETE", base+"/"+invID, owner, nil), http.StatusNoContent)
	h.expect(h.do("DELETE", base+"/"+invID, owner, nil), http.StatusNotFound)
	h.expect(h.do("POST", "/v1/invitations/accept", h.person("x"), map[string]any{"token": token}), http.StatusNotFound)

	// Expired: listed with expired=true, cannot be accepted, and reinviting reissues it.
	again := h.expect(h.do("POST", base, owner, map[string]any{"email": "x@example.com"}), http.StatusCreated)
	h.now = h.now.Add(8 * 24 * time.Hour)
	list := h.expect(h.do("GET", base, owner, nil), http.StatusOK)
	items, _ := list.body["invitations"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["expired"] != true {
		t.Fatalf("expired listing = %v", list.body)
	}
	h.expect(h.do("POST", "/v1/invitations/accept", h.tokenFor("x"), map[string]any{"token": str(again.body, "token")}), http.StatusNotFound)
	reissued := h.expect(h.do("POST", base, owner, map[string]any{"email": "x@example.com"}), http.StatusCreated)
	if str(reissued.body, "invitation", "id") != str(again.body, "invitation", "id") {
		t.Fatal("an expired invitation was not reissued")
	}
	h.expect(h.do("POST", "/v1/orgs/"+testfixture.OrgID+"/invitations", owner, map[string]any{"email": "y@example.com"}), http.StatusNotFound)
}
```

`hashOf` es `crypto.HashToken`: agregar el import
`"github.com/frannpineroo/teamup/server/internal/crypto"` y `var hashOf = crypto.HashToken`
arriba del archivo. Si `h.tokenFor` firma con la hora real y `h.now` se adelanta 8 días, el
token puede vencer: en ese test, emitir los tokens después de adelantar `h.now` o, si
`tokenFor` usa `time.Now()`, no hace falta nada (el server usa `h.now` solo para las
invitaciones). Verificarlo al correr.

Run: `cd server && go test ./internal/api -run 'Workspace|Invitation' -v`
Expected: FAIL (rutas inexistentes, 404/405).

- [ ] **Step 2: `projects.go`**

```go
package api

import (
	"errors"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/go-chi/chi/v5"

	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// workspaceFields is the body of POST and PATCH /v1/workspaces. Absent fields are nil.
type workspaceFields struct {
	Name          *string `json:"name"`
	RepoURL       *string `json:"repoUrl"`
	DefaultBranch *string `json:"defaultBranch"`
}

// apply validates the present fields and writes them into ws; create requires a name and
// defaults the branch to main. It returns the bad_request message, or "".
func (f workspaceFields) apply(ws *domain.Workspace, create bool) string {
	if f.Name != nil || create {
		name := ""
		if f.Name != nil {
			name = strings.TrimSpace(*f.Name)
		}
		if name == "" || len(name) > 100 {
			return "name is required and must be at most 100 characters"
		}
		ws.Name = name
	}
	if f.RepoURL != nil {
		u := strings.TrimSpace(*f.RepoURL)
		if len(u) > 500 {
			return "repoUrl must be at most 500 characters"
		}
		ws.RepoURL = nil
		if u != "" {
			ws.RepoURL = &u
		}
	}
	if f.DefaultBranch != nil {
		b := strings.TrimSpace(*f.DefaultBranch)
		if b == "" || len(b) > 200 || strings.IndexFunc(b, unicode.IsSpace) >= 0 {
			return "defaultBranch must be 1 to 200 characters without spaces"
		}
		ws.DefaultBranch = b
	} else if create {
		ws.DefaultBranch = "main"
	}
	return ""
}

func toWorkspaceDTO(ws domain.Workspace, role domain.OrgRole) workspaceDTO {
	return workspaceDTO{ID: ws.ID, OrgID: ws.OrgID, Name: ws.Name, RepoURL: ws.RepoURL, DefaultBranch: ws.DefaultBranch, Role: role}
}

// projectMember loads the path's workspace and the caller's membership in it: not_found
// when the workspace does not exist, forbidden when the caller is not a member.
func (s *Server) projectMember(w http.ResponseWriter, r *http.Request) (*domain.Workspace, *domain.WorkspaceMembership, bool) {
	ctx := r.Context()
	ws, err := s.store.GetWorkspace(ctx, chi.URLParam(r, "id"))
	if err != nil {
		s.storeError(w, r, err, "workspace not found", "")
		return nil, nil, false
	}
	m, err := s.store.GetWorkspaceMembership(ctx, ws.ID, claimsFrom(r).UserID())
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusForbidden, CodeForbidden, "not a member of this workspace")
		return nil, nil, false
	} else if err != nil {
		s.internal(w, r, err)
		return nil, nil, false
	}
	return ws, m, true
}

// projectAdmin is projectMember plus the owner or admin role in the workspace.
func (s *Server) projectAdmin(w http.ResponseWriter, r *http.Request) (*domain.Workspace, *domain.WorkspaceMembership, bool) {
	ws, m, ok := s.projectMember(w, r)
	if !ok {
		return nil, nil, false
	}
	if !m.Role.CanAdmin() {
		writeError(w, http.StatusForbidden, CodeForbidden, "only project owners and admins can do this")
		return nil, nil, false
	}
	return ws, m, true
}

// personalOrg is the caller's oldest org with the owner role, or nil when there is none.
func (s *Server) personalOrg(r *http.Request, userID string) (*domain.Organization, error) {
	orgs, err := s.store.ListOrgsForUser(r.Context(), userID)
	if err != nil {
		return nil, err
	}
	var best *domain.Organization
	for i := range orgs {
		o := orgs[i]
		if o.Role != domain.RoleOwner {
			continue
		}
		if best == nil || o.CreatedAt.Before(best.CreatedAt) || (o.CreatedAt.Equal(best.CreatedAt) && o.ID < best.ID) {
			org := o.Organization
			best = &org
		}
	}
	return best, nil
}

// handleCreateWorkspace is POST /v1/workspaces: a project in the caller's personal org,
// which is created first when the caller owns no org yet.
func (s *Server) handleCreateWorkspace(w http.ResponseWriter, r *http.Request) {
	var req workspaceFields
	if !decodeJSON(w, r, &req) {
		return
	}
	now := s.now()
	ws := domain.Workspace{CreatedAt: now, UpdatedAt: now}
	if msg := req.apply(&ws, true); msg != "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, msg)
		return
	}
	ctx := r.Context()
	userID := claimsFrom(r).UserID()
	user, err := s.store.GetUser(ctx, userID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "account no longer exists")
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	if ws.ID, err = crypto.RandomID("ws"); err != nil {
		s.internal(w, r, err)
		return
	}
	p := store.NewProject{Workspace: ws, OwnerID: userID, At: now}
	org, err := s.personalOrg(r, userID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	if org != nil {
		p.Workspace.OrgID = org.ID
	} else {
		name := strings.TrimSpace(user.Name)
		if name == "" {
			name, _, _ = strings.Cut(user.Email, "@")
		}
		orgID, err := crypto.RandomID("org")
		if err != nil {
			s.internal(w, r, err)
			return
		}
		p.Org = &domain.Organization{ID: orgID, Name: name, LicenseKind: domain.LicenseStandard, CreatedAt: now, UpdatedAt: now}
		p.Workspace.OrgID = orgID
	}
	base := slugify(nameOf(p))
	for attempt := 1; ; attempt++ {
		if p.Org != nil {
			p.Org.Slug = slugAttempt(base, attempt)
		}
		err = s.store.CreateProject(ctx, p)
		if err == nil || p.Org == nil || !errors.Is(err, store.ErrConflict) || attempt == 20 {
			break
		}
	}
	if err != nil {
		s.storeError(w, r, err, "not found", "could not create the project")
		return
	}
	writeJSON(w, http.StatusCreated, toWorkspaceDTO(p.Workspace, domain.RoleOwner))
}

func nameOf(p store.NewProject) string {
	if p.Org != nil {
		return p.Org.Name
	}
	return ""
}

// handleUpdateWorkspace is PATCH /v1/workspaces/{id}.
func (s *Server) handleUpdateWorkspace(w http.ResponseWriter, r *http.Request) {
	ws, m, ok := s.projectAdmin(w, r)
	if !ok {
		return
	}
	var req workspaceFields
	if !decodeJSON(w, r, &req) {
		return
	}
	if msg := req.apply(ws, false); msg != "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, msg)
		return
	}
	ws.UpdatedAt = s.now()
	if err := s.store.UpdateWorkspace(r.Context(), ws); err != nil {
		s.storeError(w, r, err, "workspace not found", "conflict")
		return
	}
	writeJSON(w, http.StatusOK, toWorkspaceDTO(*ws, m.Role))
}

// handleListWorkspaceMembers is GET /v1/workspaces/{id}/members.
func (s *Server) handleListWorkspaceMembers(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := s.projectMember(w, r)
	if !ok {
		return
	}
	members, err := s.store.ListWorkspaceMembers(r.Context(), ws.ID)
	if err != nil {
		s.storeError(w, r, err, "workspace not found", "conflict")
		return
	}
	type memberDTO struct {
		User userDTO        `json:"user"`
		Role domain.OrgRole `json:"role"`
	}
	out := make([]memberDTO, 0, len(members))
	for _, mem := range members {
		out = append(out, memberDTO{User: toUserDTO(mem.User), Role: mem.Role})
	}
	writeJSON(w, http.StatusOK, map[string]any{"members": out})
}

// handleCreateWorkspaceInvitation is POST /v1/workspaces/{id}/invitations. The raw token
// is returned exactly once and only its hash is stored. Only project owners invite owners.
func (s *Server) handleCreateWorkspaceInvitation(w http.ResponseWriter, r *http.Request) {
	ws, m, ok := s.projectAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		Email string         `json:"email"`
		Role  domain.OrgRole `json:"role"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !validEmail(email) {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "a valid email is required")
		return
	}
	if req.Role == "" {
		req.Role = domain.RoleMember
	}
	if !req.Role.Valid() {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "role must be owner, admin, member or guest")
		return
	}
	if req.Role == domain.RoleOwner && m.Role != domain.RoleOwner {
		writeError(w, http.StatusForbidden, CodeForbidden, "only owners can invite owners")
		return
	}

	ctx := r.Context()
	if u, err := s.store.GetUserByEmail(ctx, email); err == nil {
		if _, err := s.store.GetWorkspaceMembership(ctx, ws.ID, u.ID); err == nil {
			writeError(w, http.StatusConflict, CodeConflict, "that person is already in this project")
			return
		} else if !errors.Is(err, store.ErrNotFound) {
			s.internal(w, r, err)
			return
		}
	} else if !errors.Is(err, store.ErrNotFound) {
		s.internal(w, r, err)
		return
	}

	token, err := crypto.RandomToken(32)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	now := s.now()
	inv, err := s.store.GetPendingInvitation(ctx, ws.ID, email)
	switch {
	case err == nil && now.Before(inv.ExpiresAt):
		writeError(w, http.StatusConflict, CodeConflict, "a pending invitation for that email already exists")
		return
	case err == nil:
		// An expired pending invitation would block the unique constraint forever, so it is
		// reissued with a fresh token instead.
		inv.Role = req.Role
		inv.TokenHash = crypto.HashToken(token)
		inv.InvitedBy = m.UserID
		inv.ExpiresAt = now.Add(invitationTTL)
		err = s.store.UpdateInvitation(ctx, inv)
	case errors.Is(err, store.ErrNotFound):
		inv = &domain.Invitation{OrgID: ws.OrgID, WorkspaceID: ws.ID, Email: email, Role: req.Role,
			TokenHash: crypto.HashToken(token), InvitedBy: m.UserID, ExpiresAt: now.Add(invitationTTL), CreatedAt: now}
		if inv.ID, err = crypto.RandomID("inv"); err == nil {
			err = s.store.CreateInvitation(ctx, inv)
		}
	}
	if err != nil {
		s.storeError(w, r, err, "workspace not found", "a pending invitation for that email already exists")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"invitation": inv, "token": token})
}

// handleListInvitations is GET /v1/workspaces/{id}/invitations: pending ones, expired
// included and flagged.
func (s *Server) handleListInvitations(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := s.projectAdmin(w, r)
	if !ok {
		return
	}
	list, err := s.store.ListPendingInvitations(r.Context(), ws.ID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	type pendingDTO struct {
		ID        string         `json:"id"`
		Email     string         `json:"email"`
		Role      domain.OrgRole `json:"role"`
		InvitedBy string         `json:"invitedBy"`
		CreatedAt time.Time      `json:"createdAt"`
		ExpiresAt time.Time      `json:"expiresAt"`
		Expired   bool           `json:"expired"`
	}
	now := s.now()
	out := make([]pendingDTO, 0, len(list))
	for _, inv := range list {
		out = append(out, pendingDTO{ID: inv.ID, Email: inv.Email, Role: inv.Role, InvitedBy: inv.InvitedBy,
			CreatedAt: inv.CreatedAt, ExpiresAt: inv.ExpiresAt, Expired: !now.Before(inv.ExpiresAt)})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	writeJSON(w, http.StatusOK, map[string]any{"invitations": out})
}

// handleRevokeInvitation is DELETE /v1/workspaces/{id}/invitations/{invitationId}.
func (s *Server) handleRevokeInvitation(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := s.projectAdmin(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	inv, err := s.store.GetInvitation(ctx, chi.URLParam(r, "invitationId"))
	if err == nil && (inv.WorkspaceID != ws.ID || inv.AcceptedAt != nil || inv.RevokedAt != nil) {
		err = store.ErrNotFound
	}
	if err != nil {
		s.storeError(w, r, err, "invitation not found", "conflict")
		return
	}
	now := s.now()
	inv.RevokedAt = &now
	if err := s.store.UpdateInvitation(ctx, inv); err != nil {
		s.internal(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
```

- [ ] **Step 3: `tenancy.go` y rutas**

En `tenancy.go`:

- extraer de `handleCreateOrg` el cálculo del slug a

  ```go
  // slugAttempt is base for the first attempt and base-N after that.
  func slugAttempt(base string, attempt int) string {
  	if attempt > 1 {
  		return fmt.Sprintf("%s-%d", base, attempt)
  	}
  	return base
  }
  ```

  y usarlo en el loop de `handleCreateOrg` (`org.Slug = slugAttempt(base, attempt)`);
- borrar `handleCreateInvitation` entero;
- reemplazar `handleAcceptInvitation` por:

```go
// handleAcceptInvitation is POST /v1/invitations/accept. The invitation is bound to the
// address it was sent to: only a user signed in with that verified email can accept it.
// It adds the user to the invitation's workspace and, when missing, to its org; it never
// lowers an existing role. Accepting again by the same user returns the workspace.
func (s *Server) handleAcceptInvitation(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token string `json:"token"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	if req.Token == "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "token is required")
		return
	}
	ctx := r.Context()
	inv, err := s.store.GetInvitationByTokenHash(ctx, crypto.HashToken(req.Token))
	if err == nil && (inv.RevokedAt != nil || inv.WorkspaceID == "") {
		err = store.ErrNotFound
	}
	if err != nil {
		s.storeError(w, r, err, "invitation not found", "conflict")
		return
	}
	user, err := s.store.GetUser(ctx, claimsFrom(r).UserID())
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "account no longer exists")
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	now := s.now()
	if inv.AcceptedAt != nil && (inv.AcceptedBy == nil || *inv.AcceptedBy != user.ID) {
		writeError(w, http.StatusConflict, CodeConflict, "invitation already accepted")
		return
	}
	if inv.AcceptedAt == nil && !now.Before(inv.ExpiresAt) {
		writeError(w, http.StatusNotFound, CodeNotFound, "invitation has expired")
		return
	}
	if !strings.EqualFold(user.Email, inv.Email) {
		writeError(w, http.StatusForbidden, CodeForbidden, "this invitation was sent to a different email address")
		return
	}
	ws, err := s.store.GetWorkspace(ctx, inv.WorkspaceID)
	if err != nil {
		s.storeError(w, r, err, "workspace not found", "conflict")
		return
	}

	if _, err := s.store.GetOrgMembership(ctx, ws.OrgID, user.ID); errors.Is(err, store.ErrNotFound) {
		orgRole := domain.RoleMember
		if inv.Role == domain.RoleGuest {
			orgRole = domain.RoleGuest
		}
		if err := s.store.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: ws.OrgID, UserID: user.ID, Role: orgRole, CreatedAt: now}); err != nil {
			s.internal(w, r, err)
			return
		}
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	role := inv.Role
	if existing, err := s.store.GetWorkspaceMembership(ctx, ws.ID, user.ID); err == nil {
		role = existing.Role
	} else if errors.Is(err, store.ErrNotFound) {
		if err := s.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: ws.ID, UserID: user.ID,
			Role: role, CreatedAt: now}); err != nil {
			s.internal(w, r, err)
			return
		}
	} else {
		s.internal(w, r, err)
		return
	}
	if inv.AcceptedAt == nil {
		inv.AcceptedAt = &now
		inv.AcceptedBy = &user.ID
		if err := s.store.UpdateInvitation(ctx, inv); err != nil {
			s.internal(w, r, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"workspace": toWorkspaceDTO(*ws, role)})
}
```

En `server.go`, dentro del grupo autenticado: borrar
`r.Post("/orgs/{orgId}/invitations", s.handleCreateInvitation)` y agregar:

```go
			r.Post("/workspaces", s.handleCreateWorkspace)
			r.Patch("/workspaces/{id}", s.handleUpdateWorkspace)
			r.Get("/workspaces/{id}/members", s.handleListWorkspaceMembers)
			r.Post("/workspaces/{id}/invitations", s.handleCreateWorkspaceInvitation)
			r.Get("/workspaces/{id}/invitations", s.handleListInvitations)
			r.Delete("/workspaces/{id}/invitations/{invitationId}", s.handleRevokeInvitation)
```

Revisar `cors(...)`: si la lista de métodos permitidos no incluye `PATCH` y `DELETE`,
agregarlos (la desktop no usa CORS, pero el test de CORS existente no debe romperse).

- [ ] **Step 4: correr**

Run: `cd server && go vet ./... && go test ./...`
Expected: PASS.

- [ ] **Step 5: commit**

```bash
git add server/internal/api
git commit -m "feat(server): crear y editar proyectos, invitaciones por proyecto (fase 10)"
```

---

### Task 3: desktop — bridge de proyectos

**Files:**
- Create: `desktop/internal/gitsvc/remote.go`, `desktop/internal/bridge/projects.go`
- Modify: `desktop/internal/localstore/sqlite.go`, `desktop/internal/localstore/store.go`
- Modify: `desktop/internal/bridge/bridge.go` (invitaciones, `Snapshot`), `desktop/internal/bridge/git.go` (`link` por id)
- Modify: `desktop/internal/fakeserver/fakeserver.go`, `desktop/internal/shell/bridgeshim.go`
- Modify: `shared/api.md` (contrato del cliente), `AGENTS.md` (dato local)
- Test: `desktop/internal/gitsvc/remote_test.go`, `desktop/internal/localstore/sqlite_test.go`, `desktop/internal/bridge/projects_test.go`, `desktop/internal/bridge/bridge_test.go`

**Interfaces:**
- Produces (Go, `gitsvc`): `func NormalizeRepoURL(url string) string`;
  `func OriginURL(root string) (string, error)` (`""` sin `origin`).
- Produces (Go, `localstore`):
  ```go
  type RecentFolder struct { WorkspaceID, LocalPath string; LastOpenedAt *time.Time }
  RecentFolders(ctx context.Context) ([]RecentFolder, error) // this device, last_opened_at desc nulls last, then workspace_id
  TouchWorkspace(ctx context.Context, workspaceID string, at time.Time) error // no-op without a row
  ```
- Produces (Go, `bridge`):
  ```go
  type FolderInfo struct { Root string `json:"root"`; RemoteURL string `json:"remoteUrl"`; Matches []string `json:"matches"` }
  type Recent struct { WorkspaceID string `json:"workspaceId"`; LocalPath string `json:"localPath"`; DisplayPath string `json:"displayPath"`; LastOpenedAt *time.Time `json:"lastOpenedAt"`; Missing bool `json:"missing"` }
  func (b *Bridge) CreateWorkspace(inputJSON string) (json.RawMessage, error)
  func (b *Bridge) UpdateWorkspace(workspaceID, patchJSON string) (json.RawMessage, error)
  func (b *Bridge) ListWorkspaceMembers(workspaceID string) (json.RawMessage, error)
  func (b *Bridge) CreateInvitation(workspaceID, email, role string) (json.RawMessage, error)
  func (b *Bridge) ListInvitations(workspaceID string) (json.RawMessage, error)
  func (b *Bridge) RevokeInvitation(workspaceID, invitationID string) error
  func (b *Bridge) AcceptInvitation(token string) (json.RawMessage, error)
  func (b *Bridge) RecentWorkspaces() ([]Recent, error)
  func (b *Bridge) InspectFolder(path string) (FolderInfo, error)
  func (b *Bridge) CloneTo(url, parentDir string) (FolderInfo, error)
  func (b *Bridge) LinkWorkspace(workspaceID, path string) (Folder, error)
  func (b *Bridge) CloseWorkspace() error
  ```
  `HomeDir string` es un campo nuevo de `Bridge` (vacío → `os.UserHomeDir()`), para el test
  de `DisplayPath`.

- [ ] **Step 1: `NormalizeRepoURL` y `OriginURL` (test primero)**

`desktop/internal/gitsvc/remote_test.go`:

```go
package gitsvc

import (
	"os/exec"
	"testing"
)

func TestNormalizeRepoURL(t *testing.T) {
	for in, want := range map[string]string{
		"git@github.com:a/b.git":           "github.com/a/b",
		"ssh://git@github.com/a/b.git":     "github.com/a/b",
		"https://github.com/a/b":           "github.com/a/b",
		"https://user@github.com/A/B.git/": "github.com/a/b",
		"http://github.com/a/b":            "github.com/a/b",
		"https://github.com:443/a/b.git":   "github.com/a/b",
		"  https://github.com/a/b.git  ":   "github.com/a/b",
		"":                                 "",
		"not a url":                        "",
		"/local/path/repo":                 "",
	} {
		if got := NormalizeRepoURL(in); got != want {
			t.Errorf("NormalizeRepoURL(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestOriginURL(t *testing.T) {
	dir := t.TempDir()
	if out, err := exec.Command("git", "init", "-q", dir).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v %s", err, out)
	}
	got, err := OriginURL(dir)
	if err != nil || got != "" {
		t.Fatalf("no origin: %q, %v", got, err)
	}
	if out, err := exec.Command("git", "-C", dir, "remote", "add", "origin", "git@github.com:a/b.git").CombinedOutput(); err != nil {
		t.Fatalf("remote add: %v %s", err, out)
	}
	got, err = OriginURL(dir)
	if err != nil || got != "git@github.com:a/b.git" {
		t.Fatalf("origin: %q, %v", got, err)
	}
}
```

Run: `cd desktop && go test ./internal/gitsvc -run 'NormalizeRepoURL|OriginURL'` — Expected:
FAIL (no definidos).

`desktop/internal/gitsvc/remote.go`:

```go
package gitsvc

import (
	"errors"
	"net/url"
	"strings"

	"github.com/go-git/go-git/v5"
)

// NormalizeRepoURL reduces a clone URL to lowercase host/path, so the ssh, https and
// scp-like spellings of one repository compare equal. It returns "" for anything that has
// no host (a local path, garbage), which never matches.
func NormalizeRepoURL(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	var host, path string
	if i := strings.Index(s, "://"); i >= 0 {
		u, err := url.Parse(s)
		if err != nil || u.Host == "" {
			return ""
		}
		host, path = u.Hostname(), u.Path
	} else if at, colon := strings.Index(s, "@"), strings.Index(s, ":"); colon > 0 && (at < 0 || at < colon) && !strings.Contains(s[:colon], "/") {
		// scp-like: [user@]host:path
		host, path = s[at+1:colon], s[colon+1:]
	} else {
		return ""
	}
	path = strings.Trim(path, "/")
	path = strings.TrimSuffix(path, ".git")
	path = strings.Trim(path, "/")
	if host == "" || path == "" {
		return ""
	}
	return strings.ToLower(host + "/" + path)
}

// OriginURL returns the first URL of the origin remote of the clone at root, or "" when
// it has no origin.
func OriginURL(root string) (string, error) {
	repo, err := git.PlainOpenWithOptions(root, &git.PlainOpenOptions{DetectDotGit: true})
	if err != nil {
		return "", errors.Join(ErrNotRepo, err)
	}
	remote, err := repo.Remote("origin")
	if errors.Is(err, git.ErrRemoteNotFound) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if urls := remote.Config().URLs; len(urls) > 0 {
		return urls[0], nil
	}
	return "", nil
}
```

Nota: `"not a url"` no tiene `:` ni `://` → `""`; `"/local/path/repo"` tampoco. Run de nuevo:
PASS.

- [ ] **Step 2: SQLite `last_opened_at` (test primero)**

En `desktop/internal/localstore/sqlite_test.go` agregar:

```go
func TestRecentFoldersAndTouch(t *testing.T) {
	ctx := context.Background()
	s, err := OpenSQLite(filepath.Join(t.TempDir(), "teamup.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.SetWorkspaceFolder(ctx, "ws-a", "/a"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetWorkspaceFolder(ctx, "ws-b", "/b"); err != nil {
		t.Fatal(err)
	}
	// Touching a workspace without a row does nothing.
	if err := s.TouchWorkspace(ctx, "ws-none", time.Unix(300, 0)); err != nil {
		t.Fatal(err)
	}
	if err := s.TouchWorkspace(ctx, "ws-a", time.Unix(100, 0)); err != nil {
		t.Fatal(err)
	}
	if err := s.TouchWorkspace(ctx, "ws-b", time.Unix(200, 0)); err != nil {
		t.Fatal(err)
	}
	got, err := s.RecentFolders(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].WorkspaceID != "ws-b" || got[1].WorkspaceID != "ws-a" ||
		got[0].LastOpenedAt == nil || !got[0].LastOpenedAt.Equal(time.Unix(200, 0)) || got[1].LocalPath != "/a" {
		t.Fatalf("RecentFolders = %+v", got)
	}
}
```

(Usar los imports que el archivo ya tiene; agregar `time` o `path/filepath` si faltan.)

Run: `cd desktop && go test ./internal/localstore -run TestRecentFolders` — FAIL.

En `sqlite.go`, agregar al final de `migrations`:

```go
	{
		// shared/entities.md device_workspaces.last_opened_at: orders Recent on Home.
		`alter table device_workspaces add column last_opened_at text`,
	},
```

y los métodos:

```go
func (s *SQLite) TouchWorkspace(ctx context.Context, workspaceID string, at time.Time) error {
	device, err := s.Device(ctx)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx,
		`update device_workspaces set last_opened_at = ? where device_id = ? and workspace_id = ?`,
		at.UTC().Format(time.RFC3339), device.ID, workspaceID)
	return err
}

func (s *SQLite) RecentFolders(ctx context.Context) ([]RecentFolder, error) {
	device, err := s.Device(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `select workspace_id, local_path, last_opened_at from device_workspaces
		where device_id = ? order by last_opened_at is null, last_opened_at desc, workspace_id`, device.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RecentFolder
	for rows.Next() {
		var f RecentFolder
		var at sql.NullString
		if err := rows.Scan(&f.WorkspaceID, &f.LocalPath, &at); err != nil {
			return nil, err
		}
		if at.Valid {
			t, err := time.Parse(time.RFC3339, at.String)
			if err != nil {
				return nil, err
			}
			f.LastOpenedAt = &t
		}
		out = append(out, f)
	}
	return out, rows.Err()
}
```

En `store.go`, junto a `WorkspaceFolder`, agregar el tipo `RecentFolder` (ver Interfaces) y
en la interfaz `Store`:

```go
	// RecentFolders lists this device's linked workspaces, most recently opened first.
	RecentFolders(ctx context.Context) ([]RecentFolder, error)
	// TouchWorkspace stamps last_opened_at on the workspace's row; no row, no change.
	TouchWorkspace(ctx context.Context, workspaceID string, at time.Time) error
```

Si hay otra implementación de `localstore.Store` (un fake en tests), agregarle los dos
métodos. Run: PASS.

- [ ] **Step 3: tests del bridge (fallan)**

En `desktop/internal/fakeserver/fakeserver.go`:

- agregar el campo `workspaces []map[string]any` en `Server`, inicializado en `New` con el
  workspace actual de `handleMe` (`id: "ws"`, `repoUrl: "https://example.test/repo"`), y
  `func (s *Server) SetWorkspaces(ws ...map[string]any)`; `handleMe` devuelve
  `s.workspaces` (con el lock);
- registrar con `s.authorized(s.handleOrg)`:
  `POST /v1/workspaces`, `PATCH /v1/workspaces/{id}`, `GET /v1/workspaces/{id}/members`,
  `POST /v1/workspaces/{id}/invitations`, `GET /v1/workspaces/{id}/invitations`,
  `DELETE /v1/workspaces/{id}/invitations/{invitationId}`; borrar la ruta
  `POST /v1/orgs/{orgId}/invitations`;
- en `handleOrg`, `DELETE` responde `204` sin cuerpo.

`desktop/internal/bridge/projects_test.go`:

```go
package bridge_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
)

func gitRepo(t *testing.T, origin string) string {
	t.Helper()
	dir := t.TempDir()
	run := func(args ...string) {
		if out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	run("init", "-q")
	if origin != "" {
		run("remote", "add", "origin", origin)
	}
	if err := os.MkdirAll(filepath.Join(dir, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	root, _ := filepath.EvalSymlinks(dir)
	return root
}

func TestInspectFolderMatchesProjectsByRemote(t *testing.T) {
	srv := fakeserver.New(t)
	srv.SetWorkspaces(
		map[string]any{"id": "ws-a", "orgId": "org", "name": "A", "repoUrl": "https://github.com/Team/App", "defaultBranch": "main", "role": "owner"},
		map[string]any{"id": "ws-b", "orgId": "org", "name": "B", "repoUrl": "git@github.com:team/app.git", "defaultBranch": "main", "role": "member"},
		map[string]any{"id": "ws-c", "orgId": "org", "name": "C", "repoUrl": nil, "defaultBranch": "main", "role": "member"},
	)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})

	root := gitRepo(t, "ssh://git@github.com/team/app.git")
	info, err := b.InspectFolder(filepath.Join(root, "sub"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Root != root || info.RemoteURL != "ssh://git@github.com/team/app.git" || !slices.Equal(info.Matches, []string{"ws-a", "ws-b"}) {
		t.Fatalf("info = %+v", info)
	}
	none, err := b.InspectFolder(gitRepo(t, ""))
	if err != nil || none.RemoteURL != "" || len(none.Matches) != 0 || none.Matches == nil {
		t.Fatalf("no origin = %+v, %v", none, err)
	}
	if _, err := b.InspectFolder(t.TempDir()); errCode(err) != "not_a_repo" {
		t.Fatalf("plain folder: %v", err)
	}
}

func TestLinkWorkspaceRecentAndClose(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	home := t.TempDir()
	b.HomeDir = home
	repo := gitRepo(t, "https://example.test/repo")
	// Not the active workspace: linking still works.
	f, err := b.LinkWorkspace("ws-other", repo)
	if err != nil || f.Path != repo || f.State != "linked" {
		t.Fatalf("link = %+v, %v", f, err)
	}
	gone := filepath.Join(home, "code", "gone")
	if err := os.MkdirAll(gone, 0o755); err != nil {
		t.Fatal(err)
	}
	goneRepo := filepath.Join(gone)
	if out, err := exec.Command("git", "init", "-q", goneRepo).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	if _, err := b.LinkWorkspace("ws", goneRepo); err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(gone); err != nil {
		t.Fatal(err)
	}
	recent, err := b.RecentWorkspaces()
	if err != nil {
		t.Fatal(err)
	}
	if len(recent) != 2 || recent[0].WorkspaceID != "ws" || !recent[0].Missing || recent[1].Missing ||
		recent[0].DisplayPath != filepath.Join("~", "code", "gone") || recent[0].LastOpenedAt == nil {
		t.Fatalf("recent = %+v", recent)
	}

	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	if err := b.CloseWorkspace(); err != nil {
		t.Fatal(err)
	}
	if _, err := b.GitStatus(); errCode(err) != "not_linked" {
		t.Fatalf("git after close: %v", err)
	}
}

func TestProjectCallsHitTheServer(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.CreateWorkspace(`{"name":"Shop"}`); err != nil {
		t.Fatal(err)
	}
	if _, err := b.UpdateWorkspace("ws", `{"name":"Renamed"}`); err != nil {
		t.Fatal(err)
	}
	if _, err := b.ListWorkspaceMembers("ws"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.CreateInvitation("ws", "bob@example.com", "member"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.ListInvitations("ws"); err != nil {
		t.Fatal(err)
	}
	if err := b.RevokeInvitation("ws", "inv-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.AcceptInvitation("tok"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.CreateWorkspace(`not json`); errCode(err) != "bad_request" {
		t.Fatalf("bad input: %v", err)
	}
	want := []string{
		`POST /v1/workspaces {"name":"Shop"}`,
		`PATCH /v1/workspaces/ws {"name":"Renamed"}`,
		`GET /v1/workspaces/ws/members `,
		`POST /v1/workspaces/ws/invitations {"email":"bob@example.com","role":"member"}`,
		`GET /v1/workspaces/ws/invitations `,
		`DELETE /v1/workspaces/ws/invitations/inv-1 `,
		`POST /v1/invitations/accept {"token":"tok"}`,
	}
	if got := srv.OrgCalls(); !slices.Equal(got, want) {
		t.Fatalf("calls = %q", got)
	}
}
```

`errCode(err)` devuelve el `Code` de un `*bridge.Error` (`""` si no lo es); si ya existe un
helper equivalente en los tests del paquete, usar ese. Revisar si el `TrimSpace` de
`handleOrg` deja el espacio final en los `GET`: ajustar `want` a lo que produce
`r.Method+" "+r.URL.Path+" "+strings.TrimSpace(body)` (con espacio final cuando no hay
cuerpo).

En `bridge_test.go`, `TestMethodSetMatchesBridgeApi` pasa a:

```go
	want := []string{"AcceptInvitation", "AgentCLIs", "CloneTo", "CloneWorkspace", "CloseWorkspace", "CreateAgent",
		"CreateInvitation", "CreateWorkspace",
		"GitAllBranches", "GitBranches", "GitCheckout", "GitCommit", "GitCreateBranch", "GitDiff", "GitFetch",
		"GitFile", "GitHead", "GitPull", "GitPush", "GitStatus", "GitSync", "GitTree",
		"InspectFolder", "LinkWorkspace", "ListAgents", "ListInvitations", "ListMembers", "ListWorkspaceMembers",
		"Mutate", "OpenWorkspace", "PickWorkspaceFolder", "PublishPresence", "RecentWorkspaces", "Resume", "RevokeInvitation",
		"Session", "SignIn", "SignOut", "Snapshot",
		"TerminalClose", "TerminalList", "TerminalOpen", "TerminalResize", "TerminalSupported", "TerminalWrite",
		"Typing", "UpdateWorkspace", "WorkspaceFolder"}
```

y el test que hoy espera `POST /v1/orgs/org/invitations` (línea ~266) pasa a esperar
`POST /v1/workspaces/ws/invitations …` llamando `CreateInvitation("ws", …)`.

Run: `cd desktop && go test ./internal/bridge` — FAIL (compilación).

- [ ] **Step 4: implementación del bridge**

En `bridge.go`:

- borrar `CreateInvitation` y `AcceptInvitation` (se mueven a `projects.go`);
- en `Snapshot`, después de `b.setActive(workspaceID)`:
  `_ = b.store.TouchWorkspace(ctx, workspaceID, time.Now())` (best effort: Recent solo ordena).

En `git.go`, cambiar `link` para que reciba el id:

```go
func (b *Bridge) OpenWorkspace(path string) (Folder, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return b.linkTo(ctx, b.activeID(), path)
}
```

`CloneWorkspace` llama `b.linkTo(ctx, b.activeID(), dest)`. Y:

```go
// linkTo links path's clone to workspaceID on this device, active or not.
func (b *Bridge) linkTo(ctx context.Context, workspaceID, path string) (Folder, error) {
	if workspaceID == "" {
		return Folder{}, &Error{Code: "bad_request", Message: "no workspace is open"}
	}
	root, err := gitsvc.IsRepo(path)
	if err != nil {
		return Folder{}, gitError(err)
	}
	if err := b.store.SetWorkspaceFolder(ctx, workspaceID, root); err != nil {
		return Folder{}, toError(err)
	}
	_ = b.store.TouchWorkspace(ctx, workspaceID, time.Now())
	if workspaceID != b.activeID() {
		branch := ""
		if svc, err := gitsvc.Open(ctx, root, gitsvc.Options{}); err == nil {
			branch, _ = svc.CurrentBranch(ctx)
		}
		return Folder{Path: root, State: "linked", Branch: branch}, nil
	}
	b.gitMu.Lock()
	b.git, b.gitFor = nil, ""
	b.gitMu.Unlock()
	f, _, err := b.linked(ctx)
	return f, toError(err)
}
```

`desktop/internal/bridge/projects.go`:

```go
package bridge

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

// FolderInfo describes a clone picked or cloned on Home: its root, its origin URL and the
// session's projects whose repoUrl is the same repository.
type FolderInfo struct {
	Root      string   `json:"root"`
	RemoteURL string   `json:"remoteUrl"`
	Matches   []string `json:"matches"`
}

// Recent is a project linked on this device, for Home.
type Recent struct {
	WorkspaceID  string     `json:"workspaceId"`
	LocalPath    string     `json:"localPath"`
	DisplayPath  string     `json:"displayPath"`
	LastOpenedAt *time.Time `json:"lastOpenedAt"`
	Missing      bool       `json:"missing"`
}

func (b *Bridge) CreateWorkspace(inputJSON string) (json.RawMessage, error) {
	var input map[string]any
	if err := json.Unmarshal([]byte(inputJSON), &input); err != nil || input == nil {
		return nil, &Error{Code: "bad_request", Message: "project must be a JSON object"}
	}
	out, err := b.org(http.MethodPost, "/v1/workspaces", input)
	if err != nil {
		return nil, err
	}
	b.refreshMe()
	return out, nil
}

func (b *Bridge) UpdateWorkspace(workspaceID, patchJSON string) (json.RawMessage, error) {
	var patch map[string]any
	if err := json.Unmarshal([]byte(patchJSON), &patch); err != nil || patch == nil {
		return nil, &Error{Code: "bad_request", Message: "patch must be a JSON object"}
	}
	out, err := b.org(http.MethodPatch, "/v1/workspaces/"+url.PathEscape(workspaceID), patch)
	if err != nil {
		return nil, err
	}
	b.refreshMe()
	return out, nil
}

func (b *Bridge) ListWorkspaceMembers(workspaceID string) (json.RawMessage, error) {
	return b.org(http.MethodGet, "/v1/workspaces/"+url.PathEscape(workspaceID)+"/members", nil)
}

func (b *Bridge) CreateInvitation(workspaceID, email, role string) (json.RawMessage, error) {
	return b.org(http.MethodPost, "/v1/workspaces/"+url.PathEscape(workspaceID)+"/invitations",
		map[string]string{"email": email, "role": role})
}

func (b *Bridge) ListInvitations(workspaceID string) (json.RawMessage, error) {
	return b.org(http.MethodGet, "/v1/workspaces/"+url.PathEscape(workspaceID)+"/invitations", nil)
}

func (b *Bridge) RevokeInvitation(workspaceID, invitationID string) error {
	_, err := b.org(http.MethodDelete,
		"/v1/workspaces/"+url.PathEscape(workspaceID)+"/invitations/"+url.PathEscape(invitationID), nil)
	return err
}

func (b *Bridge) AcceptInvitation(token string) (json.RawMessage, error) {
	out, err := b.org(http.MethodPost, "/v1/invitations/accept", map[string]string{"token": token})
	if err != nil {
		return nil, err
	}
	b.refreshMe()
	return out, nil
}

// refreshMe re-reads /v1/me into the cache, so matches and an offline start see the new
// project. Best effort: the next Session call heals a failure.
func (b *Bridge) refreshMe() {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	if me, err := b.auth.Me(ctx); err == nil {
		_ = b.remember(ctx, me)
	}
}

func (b *Bridge) RecentWorkspaces() ([]Recent, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	rows, err := b.store.RecentFolders(ctx)
	if err != nil {
		return nil, toError(err)
	}
	home := b.HomeDir
	if home == "" {
		home, _ = os.UserHomeDir()
	}
	out := make([]Recent, 0, len(rows))
	for _, r := range rows {
		_, statErr := os.Stat(r.LocalPath)
		out = append(out, Recent{WorkspaceID: r.WorkspaceID, LocalPath: r.LocalPath, DisplayPath: tildify(r.LocalPath, home),
			LastOpenedAt: r.LastOpenedAt, Missing: statErr != nil})
	}
	return out, nil
}

func tildify(path, home string) string {
	if home == "" {
		return path
	}
	if path == home {
		return "~"
	}
	if rel, ok := strings.CutPrefix(path, home+string(filepath.Separator)); ok {
		return filepath.Join("~", rel)
	}
	return path
}

func (b *Bridge) InspectFolder(path string) (FolderInfo, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return b.inspect(ctx, path)
}

func (b *Bridge) CloneTo(url, parentDir string) (FolderInfo, error) {
	ctx, cancel := context.WithTimeout(context.Background(), cloneTimeout)
	defer cancel()
	dest, err := gitsvc.Clone(ctx, url, parentDir)
	if err != nil {
		return FolderInfo{}, gitError(err)
	}
	return b.inspect(ctx, dest)
}

func (b *Bridge) inspect(ctx context.Context, path string) (FolderInfo, error) {
	root, err := gitsvc.IsRepo(path)
	if err != nil {
		return FolderInfo{}, gitError(err)
	}
	remote, err := gitsvc.OriginURL(root)
	if err != nil {
		return FolderInfo{}, gitError(err)
	}
	info := FolderInfo{Root: root, RemoteURL: remote, Matches: []string{}}
	key := gitsvc.NormalizeRepoURL(remote)
	if key == "" {
		return info, nil
	}
	me, found, err := b.store.Me(ctx)
	if err != nil || !found {
		return info, toError(err)
	}
	var body struct {
		Workspaces []struct {
			ID      string  `json:"id"`
			RepoURL *string `json:"repoUrl"`
		} `json:"workspaces"`
	}
	if err := json.Unmarshal(me, &body); err != nil {
		return info, nil
	}
	for _, w := range body.Workspaces {
		if w.RepoURL != nil && gitsvc.NormalizeRepoURL(*w.RepoURL) == key {
			info.Matches = append(info.Matches, w.ID)
		}
	}
	return info, nil
}

func (b *Bridge) LinkWorkspace(workspaceID, path string) (Folder, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return b.linkTo(ctx, workspaceID, path)
}

// CloseWorkspace leaves the active project: git calls answer not_linked and its sync
// loop stops until a snapshot of some project is loaded again.
func (b *Bridge) CloseWorkspace() error {
	id := b.activeID()
	b.setActive("")
	if id == "" {
		return nil
	}
	b.mu.Lock()
	w := b.workspaces[id]
	delete(b.workspaces, id)
	b.mu.Unlock()
	if w != nil {
		w.Stop()
	}
	return nil
}
```

Agregar el campo `HomeDir string` a `Bridge` (junto a `PickFolder`), con comentario
`// HomeDir is shown as ~ in Recent; empty means os.UserHomeDir.` Si `gitError` no mapea
`ErrNotRepo` envuelto con `errors.Join`, usar `fmt.Errorf("%w: %v", ErrNotRepo, err)` en
`OriginURL`, como `IsRepo`.

En `desktop/internal/shell/bridgeshim.go`, `Methods` agrega `"CreateWorkspace",
"UpdateWorkspace", "ListWorkspaceMembers", "ListInvitations", "RevokeInvitation",
"RecentWorkspaces", "InspectFolder", "CloneTo", "LinkWorkspace", "CloseWorkspace"`. Si
`shell_test.go` compara la lista, actualizarlo.

- [ ] **Step 5: specs y AGENTS**

`shared/api.md`, en el contrato del cliente (`WorkspaceClient`): reemplazar las líneas de
invitaciones por las firmas de la tarea 4 (`createWorkspace`, `updateWorkspace`,
`listWorkspaceMembers`, `createInvitation(workspaceId, …)`, `listInvitations`,
`revokeInvitation`, `acceptInvitation` → `{ workspace }`) y agregar el `ProjectPort`
(`recent`, `inspectFolder`, `cloneTo`, `link`, `close`) con un comentario por método. En el
párrafo "The org calls map one to one…" dejar solo members y agents de org, y agregar
"Project calls map to the `/v1/workspaces` routes; createWorkspace, updateWorkspace and
acceptInvitation refresh the cached `/v1/me`."

`AGENTS.md`, sección Desktop: agregar a "Local data lives in…" `device_workspaces` con
`last_opened_at` (orden de Recent).

- [ ] **Step 6: correr**

Run: `cd desktop && go vet ./... && go test ./...`
Expected: PASS.

- [ ] **Step 7: commit**

```bash
git add desktop shared/api.md AGENTS.md
git commit -m "feat(desktop): proyectos en el bridge, carpetas por remote y recientes (fase 10)"
```

---

### Task 4: frontend — cliente

**Files:**
- Modify: `frontend/src/client/types.ts`, `frontend/src/client/bridgeClient.ts`, `frontend/src/test/fakeClient.ts`
- Modify: `frontend/src/views/Team.tsx` (solo para compilar: la llamada a `createInvitation`)
- Test: `frontend/src/client/bridgeClient.test.ts`

**Interfaces:**
- Produces (TS, `client/types.ts`):
  ```ts
  export type WorkspaceInput = { name: string; repoUrl?: string | null; defaultBranch?: string }
  export type WorkspacePatch = Partial<WorkspaceInput>
  export type PendingInvitation = { id: string; email: string; role: OrgRole; invitedBy: string; createdAt: string; expiresAt: string; expired: boolean }
  export type RecentWorkspace = { workspaceId: string; localPath: string; displayPath: string; lastOpenedAt: string | null; missing: boolean }
  export type FolderInfo = { root: string; remoteUrl: string; matches: string[] }
  export type ProjectPort = {
    recent(): Promise<RecentWorkspace[]>
    inspectFolder(path: string): Promise<FolderInfo>
    cloneTo(url: string, parentDir: string): Promise<FolderInfo>
    link(workspaceId: string, path: string): Promise<WorkspaceFolder>
    close(): Promise<void>
  }
  // WorkspaceClient:
  createWorkspace(input: WorkspaceInput): Promise<SessionWorkspace>
  updateWorkspace(workspaceId: string, patch: WorkspacePatch): Promise<SessionWorkspace>
  listWorkspaceMembers(workspaceId: string): Promise<OrgMember[]>
  createInvitation(workspaceId: string, email: string, role: OrgRole): Promise<{ invitation: Invitation; token: string }>
  listInvitations(workspaceId: string): Promise<PendingInvitation[]>
  revokeInvitation(workspaceId: string, invitationId: string): Promise<void>
  acceptInvitation(token: string): Promise<{ workspace: SessionWorkspace }>
  projects: ProjectPort
  ```
  `Invitation` agrega `workspaceId: string` y `revokedAt: string | null`.
- Produces (TS, `FakeClient`): `projects` con `vi.fn` (recent → `[]`, inspectFolder →
  `{ root: path, remoteUrl: '', matches: [] }`, cloneTo → `{ root: parentDir + '/app', … }`,
  link → linked folder, close → void); `createWorkspace` agrega el proyecto a
  `sessionValue.workspaces` con id `ws-new-N` y lo devuelve; `acceptInvitation` devuelve
  `{ workspace: sessionValue.workspaces[0] }` (configurable con `acceptResult`);
  `members`, `invitations` como arrays públicos; `revokeInvitation` lo saca de `invitations`.

- [ ] **Step 1: test (falla)**

En `bridgeClient.test.ts`, siguiendo el patrón del archivo (un `window.teamup` falso con
`vi.fn`), agregar:

```ts
it('maps the project calls to the bridge', async () => {
  const api = installBridge({
    CreateWorkspace: vi.fn(async () => ({ id: 'ws-2', orgId: 'o', name: 'Shop', repoUrl: null, defaultBranch: 'main', role: 'owner' })),
    UpdateWorkspace: vi.fn(async () => ({ id: 'ws-2', orgId: 'o', name: 'New', repoUrl: null, defaultBranch: 'main', role: 'owner' })),
    ListWorkspaceMembers: vi.fn(async () => ({ members: [] })),
    CreateInvitation: vi.fn(async () => ({ invitation: {}, token: 't' })),
    ListInvitations: vi.fn(async () => ({ invitations: [{ id: 'i' }] })),
    RevokeInvitation: vi.fn(async () => undefined),
    AcceptInvitation: vi.fn(async () => ({ workspace: { id: 'ws-2' } })),
    RecentWorkspaces: vi.fn(async () => []),
    InspectFolder: vi.fn(async () => ({ root: '/r', remoteUrl: '', matches: [] })),
    CloneTo: vi.fn(async () => ({ root: '/p/app', remoteUrl: 'u', matches: [] })),
    LinkWorkspace: vi.fn(async () => ({ path: '/r', state: 'linked', branch: 'main' })),
    CloseWorkspace: vi.fn(async () => undefined),
  })
  const c = new BridgeClient()
  expect((await c.createWorkspace({ name: 'Shop' })).id).toBe('ws-2')
  expect(api.CreateWorkspace).toHaveBeenCalledWith('{"name":"Shop"}')
  await c.updateWorkspace('ws-2', { name: 'New' })
  expect(api.UpdateWorkspace).toHaveBeenCalledWith('ws-2', '{"name":"New"}')
  expect(await c.listWorkspaceMembers('ws-2')).toEqual([])
  await c.createInvitation('ws-2', 'a@b.c', 'member')
  expect(api.CreateInvitation).toHaveBeenCalledWith('ws-2', 'a@b.c', 'member')
  expect(await c.listInvitations('ws-2')).toEqual([{ id: 'i' }])
  await c.revokeInvitation('ws-2', 'i')
  expect(api.RevokeInvitation).toHaveBeenCalledWith('ws-2', 'i')
  expect((await c.acceptInvitation('tok')).workspace.id).toBe('ws-2')
  await c.projects.recent()
  await c.projects.inspectFolder('/r')
  await c.projects.cloneTo('u', '/p')
  expect(api.CloneTo).toHaveBeenCalledWith('u', '/p')
  await c.projects.link('ws-2', '/r')
  expect(api.LinkWorkspace).toHaveBeenCalledWith('ws-2', '/r')
  await c.projects.close()
  expect(api.CloseWorkspace).toHaveBeenCalled()
})

it('turns a project bridge failure into an ApiError', async () => {
  installBridge({ InspectFolder: vi.fn(async () => { throw { cause: JSON.stringify({ code: 'not_a_repo', message: 'no' }) } }) })
  await expect(new BridgeClient().projects.inspectFolder('/x')).rejects.toMatchObject({ code: 'not_a_repo' })
})
```

`installBridge(partial)` es el helper que ya usa el archivo para armar `window.teamup` (si
se llama distinto, usar ese; si no existe, definirlo arriba del archivo: completa los
métodos que falten con `vi.fn(async () => undefined)`, asigna `window.teamup` y devuelve el
objeto).

Run: `cd frontend && npx vitest run src/client/bridgeClient.test.ts` — FAIL.

- [ ] **Step 2: implementación**

`types.ts`: agregar los tipos de Interfaces, actualizar `Invitation` y, en
`WorkspaceClient`, reemplazar las dos líneas de invitaciones por las firmas nuevas (comentario:
`// Projects (REST, not ops). createWorkspace, updateWorkspace and acceptInvitation refresh
the cached session on the Go side.`) y agregar `projects: ProjectPort`.

`bridgeClient.ts`, `BridgeApi`:

```ts
  CreateWorkspace(inputJson: string): Promise<SessionWorkspace>
  UpdateWorkspace(workspaceId: string, patchJson: string): Promise<SessionWorkspace>
  ListWorkspaceMembers(workspaceId: string): Promise<{ members: OrgMember[] }>
  CreateInvitation(workspaceId: string, email: string, role: OrgRole): Promise<{ invitation: Invitation; token: string }>
  ListInvitations(workspaceId: string): Promise<{ invitations: PendingInvitation[] }>
  RevokeInvitation(workspaceId: string, invitationId: string): Promise<void>
  AcceptInvitation(token: string): Promise<{ workspace: SessionWorkspace }>
  RecentWorkspaces(): Promise<RecentWorkspace[] | null>
  InspectFolder(path: string): Promise<FolderInfo>
  CloneTo(url: string, parentDir: string): Promise<FolderInfo>
  LinkWorkspace(workspaceId: string, path: string): Promise<WorkspaceFolder>
  CloseWorkspace(): Promise<void>
```

y en `BridgeClient`:

```ts
  createWorkspace(input: WorkspaceInput): Promise<SessionWorkspace> {
    return viaBridge(this.api.CreateWorkspace(JSON.stringify(input)))
  }

  updateWorkspace(workspaceId: string, patch: WorkspacePatch): Promise<SessionWorkspace> {
    return viaBridge(this.api.UpdateWorkspace(workspaceId, JSON.stringify(patch)))
  }

  async listWorkspaceMembers(workspaceId: string): Promise<OrgMember[]> {
    return (await viaBridge(this.api.ListWorkspaceMembers(workspaceId))).members
  }

  createInvitation(workspaceId: string, email: string, role: OrgRole): Promise<{ invitation: Invitation; token: string }> {
    return viaBridge(this.api.CreateInvitation(workspaceId, email, role))
  }

  async listInvitations(workspaceId: string): Promise<PendingInvitation[]> {
    return (await viaBridge(this.api.ListInvitations(workspaceId))).invitations
  }

  revokeInvitation(workspaceId: string, invitationId: string): Promise<void> {
    return viaBridge(this.api.RevokeInvitation(workspaceId, invitationId))
  }

  acceptInvitation(token: string): Promise<{ workspace: SessionWorkspace }> {
    return viaBridge(this.api.AcceptInvitation(token))
  }

  readonly projects: ProjectPort = {
    // Go returns null for an empty slice.
    recent: async () => (await viaBridge(this.api.RecentWorkspaces())) ?? [],
    inspectFolder: (path) => viaBridge(this.api.InspectFolder(path)),
    cloneTo: (url, parentDir) => viaBridge(this.api.CloneTo(url, parentDir)),
    link: (workspaceId, path) => viaBridge(this.api.LinkWorkspace(workspaceId, path)),
    close: () => viaBridge(this.api.CloseWorkspace()),
  }
```

Borrar los `createInvitation(orgId…)`/`acceptInvitation` viejos.

`fakeClient.ts`: reemplazar `createInvitation`/`acceptInvitation` y agregar lo de Interfaces:

```ts
  members: OrgMember[] = []
  invitations: PendingInvitation[] = []
  acceptResult: SessionWorkspace | null = null
  private created = 0
  async createWorkspace(input: WorkspaceInput): Promise<SessionWorkspace> {
    this.created += 1
    const ws: SessionWorkspace = { id: `ws-new-${this.created}`, orgId: 'org-1', name: input.name,
      repoUrl: input.repoUrl ?? null, defaultBranch: input.defaultBranch ?? 'main', role: 'owner' }
    if (this.sessionValue) this.sessionValue = { ...this.sessionValue, workspaces: [...this.sessionValue.workspaces, ws] }
    return ws
  }
  updateWorkspace = vi.fn(async (workspaceId: string, patch: WorkspacePatch): Promise<SessionWorkspace> => {
    const cur = this.sessionValue?.workspaces.find((w) => w.id === workspaceId)
    if (!cur) throw new Error('not found')
    const next = { ...cur, ...patch, repoUrl: patch.repoUrl === undefined ? cur.repoUrl : patch.repoUrl ?? null }
    if (this.sessionValue) this.sessionValue = { ...this.sessionValue, workspaces: this.sessionValue.workspaces.map((w) => (w.id === workspaceId ? next : w)) }
    return next
  })
  async listWorkspaceMembers(_workspaceId: string) {
    return this.members
  }
  createInvitation = vi.fn(async (workspaceId: string, email: string, role: OrgRole) => {
    const invitation: Invitation = { id: `inv-${email}`, orgId: 'org-1', workspaceId, email, role, invitedBy: 'user-1',
      expiresAt: '2030-01-01T00:00:00Z', acceptedAt: null, acceptedBy: null, revokedAt: null, createdAt: '2026-10-01T00:00:00Z' }
    this.invitations = [{ id: invitation.id, email, role, invitedBy: 'user-1', createdAt: invitation.createdAt,
      expiresAt: invitation.expiresAt, expired: false }, ...this.invitations]
    return { invitation, token: `token-${email}` }
  })
  async listInvitations(_workspaceId: string) {
    return this.invitations
  }
  revokeInvitation = vi.fn(async (_workspaceId: string, invitationId: string) => {
    this.invitations = this.invitations.filter((i) => i.id !== invitationId)
  })
  acceptInvitation = vi.fn(async (_token: string) => {
    const workspace = this.acceptResult ?? this.sessionValue?.workspaces[0]
    if (!workspace) throw new Error('invitation not found')
    return { workspace }
  })
  projects = {
    recent: vi.fn(async (): Promise<RecentWorkspace[]> => []),
    inspectFolder: vi.fn(async (path: string): Promise<FolderInfo> => ({ root: path, remoteUrl: '', matches: [] })),
    cloneTo: vi.fn(async (_url: string, parentDir: string): Promise<FolderInfo> => ({ root: `${parentDir}/app`, remoteUrl: '', matches: [] })),
    link: vi.fn(async (_workspaceId: string, path: string): Promise<WorkspaceFolder> => ({ path, state: 'linked', branch: 'main' })),
    close: vi.fn(async () => {}),
  }
```

(con los imports de tipos que hagan falta). En `Team.tsx`, `InviteForm` llama
`client.createInvitation(workspace.id, …)` para compilar; la tarea 7 lo mueve.

- [ ] **Step 3: correr**

Run: `cd frontend && npx tsc -b && npx vitest run`
Expected: PASS (los tests de Team que usen la firma vieja se ajustan al id del proyecto).

- [ ] **Step 4: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): cliente de proyectos e invitaciones por proyecto (fase 10)"
```

---

### Task 5: frontend — sesión, cambio de proyecto y terminales

**Files:**
- Create: `frontend/src/store/session.tsx`, `frontend/src/Root.tsx`, `frontend/src/components/LeaveDialog.tsx`
- Modify: `frontend/src/main.tsx`, `frontend/src/store/workspace.tsx`, `frontend/src/store/terminal.ts`, `frontend/src/components/BootScreen.tsx`, `frontend/src/test/boot.tsx`
- Test: `frontend/src/store/session.test.tsx`, `frontend/src/store/terminal.test.ts`

**Interfaces:**
- Consumes: `client.session/signIn/projects.close` (tarea 4).
- Produces (TS, `store/session.tsx`):
  ```ts
  export type Screen = { kind: 'home' } | { kind: 'project'; id: string }
  export type SessionApi = {
    session: Session
    screen: Screen
    notice: string | null              // shown once on Home, e.g. lost access
    openProject(id: string): void      // through the leave guard
    goHome(notice?: string): void      // through the leave guard
    lost(id: string): void             // no guard: closes tabs, goes Home with "You no longer have access to <name>"
    refresh(): Promise<Session>        // re-reads client.session()
    clearNotice(): void
  }
  export function SessionProvider({ children }: { children: ReactNode }): JSX.Element
  export function useSession(): SessionApi
  export const SessionCtx: React.Context<SessionApi | null>
  ```
- Produces (TS, `store/terminal.ts`): `liveTabCount(s: TerminalState): number`;
  `terminal.closeAll(): Promise<void>`.
- Produces (TS, `WorkspaceProvider`): props `{ workspaceId?: string; onLost?: () => void; children }`.
  Sin `workspaceId` usa `session.workspaces[0]` (los tests actuales). El dominio agrega
  `workspaceRole: OrgRole` (rol en el proyecto, de la sesión).

- [ ] **Step 1: tests (fallan)**

`terminal.test.ts`, agregar:

```ts
it('closeAll closes every tab and counts only live ones', async () => {
  const client = await freshClient()
  const { terminal, liveTabCount, resetTerminalStore } = await import('./terminal')
  resetTerminalStore()
  await terminal.openTab('shell')
  await terminal.openTab('shell')
  const [first] = terminal.getState().tabs
  terminal.markExited(first.id, 0)
  expect(liveTabCount(terminal.getState())).toBe(1)
  await terminal.closeAll()
  expect(terminal.getState().tabs).toEqual([])
  expect(terminal.getState().activeId).toBeNull()
  expect(client.terminal.close).toHaveBeenCalledTimes(2)
})
```

(Adaptar a cómo el archivo ya importa el store y el `FakeClient`; si `client.terminal.close`
no es `vi.fn`, contar con un spy.)

`store/session.test.tsx`:

```tsx
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { freshClient } from '../test/boot'
import { session } from '../test/builders'
import type { FakeClient } from '../test/fakeClient'

let client: FakeClient

async function mount() {
  const { SessionProvider, useSession } = await import('./session')
  const { terminal, resetTerminalStore } = await import('./terminal')
  resetTerminalStore()
  let api: ReturnType<typeof useSession> | null = null
  function Probe() {
    api = useSession()
    return <span data-testid="screen">{api.screen.kind === 'home' ? 'home' : api.screen.id}</span>
  }
  render(
    <SessionProvider>
      <Probe />
    </SessionProvider>,
  )
  await waitFor(() => expect(api).not.toBeNull())
  return { get api() { return api! }, terminal }
}

describe('SessionProvider', () => {
  beforeEach(async () => {
    client = await freshClient()
    client.sessionValue = session()
  })

  it('starts on Home even with projects', async () => {
    await mount()
    expect(screen.getByTestId('screen').textContent).toBe('home')
  })

  it('opens a project and goes home', async () => {
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    expect(screen.getByTestId('screen').textContent).toBe('ws-1')
    act(() => s.api.goHome())
    await waitFor(() => expect(screen.getByTestId('screen').textContent).toBe('home'))
    expect(client.projects.close).toHaveBeenCalled()
  })

  it('asks before closing live terminals and keeps them on cancel', async () => {
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    await act(() => s.terminal.openTab('shell'))
    act(() => s.api.goHome())
    expect(screen.getByRole('dialog', { name: 'Close terminals' })).toBeTruthy()
    expect(screen.getByText('1 terminal is open and will be closed.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByTestId('screen').textContent).toBe('ws-1')
    expect(s.terminal.getState().tabs).toHaveLength(1)

    act(() => s.api.goHome())
    await userEvent.click(screen.getByRole('button', { name: 'Close terminals' }))
    await waitFor(() => expect(screen.getByTestId('screen').textContent).toBe('home'))
    expect(s.terminal.getState().tabs).toHaveLength(0)
  })

  it('lost() goes home with a notice and rereads the session', async () => {
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    client.sessionValue = { ...session(), workspaces: [] }
    await act(async () => s.api.lost('ws-1'))
    expect(screen.getByTestId('screen').textContent).toBe('home')
    expect(s.api.notice).toBe('You no longer have access to Workspace')
    await waitFor(() => expect(s.api.session.workspaces).toHaveLength(0))
  })
})
```

Agregar a `store/workspace.test.tsx`:

```tsx
it('calls onLost when the snapshot is forbidden', async () => {
  const client = await freshClient()
  client.sessionValue = session()
  client.snapshot = async () => {
    throw new ApiError('forbidden', 'not a member of this workspace')
  }
  const { WorkspaceProvider } = await import('./workspace')
  const onLost = vi.fn()
  render(
    <WorkspaceProvider workspaceId="ws-1" onLost={onLost}>
      <span />
    </WorkspaceProvider>,
  )
  await waitFor(() => expect(onLost).toHaveBeenCalled())
})
```

Run: `cd frontend && npx vitest run src/store` — FAIL.

- [ ] **Step 2: terminal store**

En `store/terminal.ts`:

```ts
/** Tabs whose process is still running. */
export function liveTabCount(s: TerminalState): number {
  return s.tabs.filter((t) => t.exited === null).length
}
```

y en `terminal`:

```ts
  /** Closes every tab: leaving a project ends its terminals. */
  async closeAll() {
    const ids = state.tabs.map((t) => t.id)
    set({ tabs: [], activeId: null, error: null, mode: 'collapsed' })
    await Promise.all(ids.map((id) => client.terminal.close(id).catch(() => {})))
  },
```

- [ ] **Step 3: `LeaveDialog` y `session.tsx`**

`components/LeaveDialog.tsx`:

```tsx
import { Dialog } from './Dialog'

/** Confirms leaving a project while terminals still run. */
export function LeaveDialog({ count, onCancel, onConfirm }: { count: number; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Dialog label="Close terminals" onClose={onCancel}>
      <h2>Close terminals?</h2>
      <p>{count === 1 ? '1 terminal is open and will be closed.' : `${count} terminals are open and will be closed.`}</p>
      <div className="modal-actions">
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary" type="button" onClick={onConfirm}>
          Close terminals
        </button>
      </div>
    </Dialog>
  )
}
```

(Usar la clase de acciones que ya usan los diálogos de `GroupDialogs.tsx`, si se llama
distinto que `modal-actions`.)

`store/session.tsx`:

```tsx
/**
 * The signed-in session and which screen is up: Home or one project. It sits above
 * WorkspaceProvider, which is mounted per project, so switching projects starts clean.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { client } from '../client'
import type { Session } from '../client/types'
import { BootScreen } from '../components/BootScreen'
import { LeaveDialog } from '../components/LeaveDialog'
import type { LoadState } from './status'
import { liveTabCount, terminal } from './terminal'

export type Screen = { kind: 'home' } | { kind: 'project'; id: string }

export type SessionApi = {
  session: Session
  screen: Screen
  notice: string | null
  openProject(id: string): void
  goHome(notice?: string): void
  lost(id: string): void
  refresh(): Promise<Session>
  clearNotice(): void
}

export const SessionCtx = createContext<SessionApi | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<LoadState>({ status: 'loading' })
  const [session, setSession] = useState<Session | null>(null)
  const [screen, setScreen] = useState<Screen>({ kind: 'home' })
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState<{ count: number; go: () => void } | null>(null)
  const sessionRef = useRef<Session | null>(null)
  sessionRef.current = session

  const start = useCallback(() => {
    setBoot({ status: 'loading' })
    void (async () => {
      try {
        const s = (await client.session()) ?? (await client.signIn('github'))
        setSession(s)
        setBoot({ status: 'ready' })
      } catch (err) {
        setBoot({ status: 'error', message: err instanceof Error && err.message ? err.message : 'Could not sign in' })
      }
    })()
  }, [])

  useEffect(start, [start])

  const refresh = useCallback(async () => {
    const s = await client.session()
    if (!s) throw new Error('Signed out')
    setSession(s)
    return s
  }, [])

  // Leaving the current screen ends its terminals: ask first when any still runs.
  const leave = useCallback((go: () => void) => {
    const run = () => {
      void terminal.closeAll()
      void client.projects.close().catch(() => {})
      go()
    }
    const count = liveTabCount(terminal.getState())
    if (count === 0) run()
    else setPending({ count, go: run })
  }, [])

  const api = useMemo<SessionApi | null>(() => {
    if (!session) return null
    return {
      session,
      screen,
      notice,
      openProject: (id) => {
        if (screen.kind === 'project' && screen.id === id) return
        leave(() => {
          setNotice(null)
          setScreen({ kind: 'project', id })
        })
      },
      goHome: (text) =>
        leave(() => {
          setNotice(text ?? null)
          setScreen({ kind: 'home' })
        }),
      lost: (id) => {
        const name = sessionRef.current?.workspaces.find((w) => w.id === id)?.name ?? 'that project'
        void terminal.closeAll()
        void client.projects.close().catch(() => {})
        setNotice(`You no longer have access to ${name}`)
        setScreen({ kind: 'home' })
        void refresh().catch(() => {})
      },
      refresh,
      clearNotice: () => setNotice(null),
    }
  }, [session, screen, notice, leave, refresh])

  if (!api) {
    return <BootScreen state={boot.status === 'error' ? boot : { status: 'loading' }} onRetry={start} />
  }
  return (
    <SessionCtx.Provider value={api}>
      {children}
      {pending && (
        <LeaveDialog
          count={pending.count}
          onCancel={() => setPending(null)}
          onConfirm={() => {
            const go = pending.go
            setPending(null)
            go()
          }}
        />
      )}
    </SessionCtx.Provider>
  )
}

export function useSession(): SessionApi {
  const api = useContext(SessionCtx)
  if (!api) throw new Error('useSession outside SessionProvider')
  return api
}
```

- [ ] **Step 4: `WorkspaceProvider`, `BootScreen`, `Root`, `main`**

`store/workspace.tsx`:

- firma `export function WorkspaceProvider({ children, workspaceId: wantedId, onLost }: { children: ReactNode; workspaceId?: string; onLost?: () => void })`;
- en `startBoot`: `const workspaceId = wantedId ?? session.workspaces[0]?.id`; buscar el
  `SessionWorkspace` de ese id (`const meta = session.workspaces.find((w) => w.id === workspaceId)`);
  si no hay `meta`, `onLost?.()` y `setBoot({ status: 'error', message: NO_WORKSPACE })`;
  `orgId` sale de `meta.orgId`; guardar `meta.role` en un ref nuevo `workspaceRoleRef`;
- en el `catch` de `startBoot`: si `errorCode(err)` es `forbidden` o `not_found` y hay
  `onLost`, llamar `onLost()` y no poner error;
- borrar `joinedOrgRef`, `JOINED_WITHOUT_WORKSPACE`, `joinWithInvitation` y la prop `onJoin`;
  `NO_WORKSPACE` pasa a `'No project available'`;
- agregar `workspaceRole: OrgRole` al tipo `Domain` y al valor (de `workspaceRoleRef`, por
  defecto `'guest'`), y `startBoot` depende de `wantedId`/`onLost` (guardar `onLost` en un ref
  para no reiniciar el boot si cambia la identidad).

`components/BootScreen.tsx`: quitar `onJoin` y su formulario; textos `Loading project…` y
`Could not load project`. El arranque (sesión) usa el mismo componente: cambiar el texto de
carga a `Loading…` si `state` no trae mensaje es innecesario; dejar `Loading project…` en
`WorkspaceProvider` y pasar una prop opcional `loadingText` (`'Signing in…'` desde
`SessionProvider`).

`frontend/src/Root.tsx`:

```tsx
import App from './App'
import { useSession } from './store/session'
import { WorkspaceProvider } from './store/workspace'
import { Home } from './views/Home'

/** Home, or the open project with its own WorkspaceProvider (keyed, so nothing leaks between projects). */
export function Root() {
  const { screen, lost } = useSession()
  if (screen.kind === 'home') return <Home />
  return (
    <WorkspaceProvider key={screen.id} workspaceId={screen.id} onLost={() => lost(screen.id)}>
      <App />
    </WorkspaceProvider>
  )
}
```

Como `Home` llega en la tarea 6, en esta tarea crear `views/Home.tsx` mínimo (lista de
proyectos de la sesión, cada uno un botón que llama `openProject(id)`); la tarea 6 lo
reemplaza.

`main.tsx`:

```tsx
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <Root />
    </SessionProvider>
  </StrictMode>,
)
```

`test/boot.tsx`: `bootWorkspace` envuelve en un `SessionCtx.Provider` con un valor de prueba
(`session: client.sessionValue`, `screen: { kind: 'project', id: 'ws-1' }`, `notice: null`,
funciones `vi.fn()`), y lo expone como `sessionApi` en el objeto que devuelve, para que los
tests de la tarea 7 verifiquen `openProject`/`goHome`.

- [ ] **Step 5: correr**

Run: `cd frontend && npx tsc -b && npx vitest run`
Expected: PASS.

- [ ] **Step 6: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): sesión con Inicio o proyecto y cierre de terminales al salir (fase 10)"
```

---

### Task 6: frontend — Inicio

**Files:**
- Modify (reemplaza el mínimo de la tarea 5): `frontend/src/views/Home.tsx`
- Create: `frontend/src/components/ProjectDialogs.tsx`
- Modify: `frontend/src/index.css`, `frontend/src/views/LinkRepo.tsx` (exportar `explain`)
- Test: `frontend/src/views/Home.test.tsx`

**Interfaces:**
- Consumes: `useSession()` (tarea 5); `client.projects.*`, `client.createWorkspace`,
  `client.acceptInvitation`, `client.git.pickFolder` (tarea 4).
- Produces (TS, `components/ProjectDialogs.tsx`):
  ```ts
  export function NewProjectDialog(props: { initial?: { name?: string; repoUrl?: string }; onClose(): void; onCreated(ws: SessionWorkspace): void | Promise<void> }): JSX.Element
  export function ChooseProjectDialog(props: { projects: SessionWorkspace[]; onClose(): void; onChoose(id: string): void }): JSX.Element
  ```
  `NewProjectDialog` crea con `client.createWorkspace`, muestra el error del server debajo y
  deshabilita Create mientras corre. Lo usa también el selector (tarea 7).
- Produces (TS, `views/LinkRepo.tsx`): `export function explain(err: unknown): string`.

- [ ] **Step 1: tests (fallan)**

`views/Home.test.tsx`:

```tsx
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { freshClient } from '../test/boot'
import { session } from '../test/builders'
import type { FakeClient } from '../test/fakeClient'
import type { SessionApi } from '../store/session'

let client: FakeClient

async function renderHome(overrides: Partial<SessionApi> = {}) {
  const { SessionCtx } = await import('../store/session')
  const { Home } = await import('./Home')
  const api: SessionApi = {
    session: client.sessionValue!,
    screen: { kind: 'home' },
    notice: null,
    openProject: vi.fn(),
    goHome: vi.fn(),
    lost: vi.fn(),
    refresh: vi.fn(async () => client.sessionValue!),
    clearNotice: vi.fn(),
    ...overrides,
  }
  render(
    <SessionCtx.Provider value={api}>
      <Home />
    </SessionCtx.Provider>,
  )
  return api
}

const ws = (id: string, name: string, repoUrl: string | null = null) =>
  ({ id, orgId: 'org-1', name, repoUrl, defaultBranch: 'main', role: 'owner' as const })

describe('Home', () => {
  beforeEach(async () => {
    client = await freshClient()
    client.sessionValue = { ...session(), workspaces: [ws('ws-a', 'Alpha'), ws('ws-b', 'Beta'), ws('ws-c', 'Gamma')] }
  })

  it('lists recent projects first, then the rest by name', async () => {
    client.projects.recent.mockResolvedValue([
      { workspaceId: 'ws-c', localPath: '/u/c', displayPath: '~/c', lastOpenedAt: '2026-10-01T10:00:00Z', missing: false },
      { workspaceId: 'ws-b', localPath: '/u/b', displayPath: '~/b', lastOpenedAt: '2026-09-01T10:00:00Z', missing: true },
    ])
    await renderHome()
    const list = await screen.findByRole('list', { name: 'Recent' })
    await waitFor(() => expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual([
      expect.stringContaining('Gamma'),
      expect.stringContaining('Beta'),
      expect.stringContaining('Alpha'),
    ]))
    expect(within(list).getByText('Folder not found')).toBeTruthy()
    expect(within(list).getByText('Not on this computer')).toBeTruthy()
  })

  it('opens a project from Recent', async () => {
    const api = await renderHome()
    await userEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
    expect(api.openProject).toHaveBeenCalledWith('ws-a')
  })

  it('Open folder with one match links and opens it', async () => {
    client.git.pickFolder.mockResolvedValue('/code/app')
    client.projects.inspectFolder.mockResolvedValue({ root: '/code/app', remoteUrl: 'git@x:a/b.git', matches: ['ws-b'] })
    const api = await renderHome()
    await userEvent.click(screen.getByRole('button', { name: 'Open folder…' }))
    await waitFor(() => expect(api.openProject).toHaveBeenCalledWith('ws-b'))
    expect(client.projects.link).toHaveBeenCalledWith('ws-b', '/code/app')
  })

  it('Open folder with several matches asks which project', async () => {
    client.git.pickFolder.mockResolvedValue('/code/app')
    client.projects.inspectFolder.mockResolvedValue({ root: '/code/app', remoteUrl: 'u', matches: ['ws-a', 'ws-c'] })
    const api = await renderHome()
    await userEvent.click(screen.getByRole('button', { name: 'Open folder…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a project' })
    await userEvent.click(within(dialog).getByRole('button', { name: /Gamma/ }))
    await waitFor(() => expect(api.openProject).toHaveBeenCalledWith('ws-c'))
    expect(client.projects.link).toHaveBeenCalledWith('ws-c', '/code/app')
  })

  it('Open folder without a match proposes a new project with the folder data', async () => {
    client.git.pickFolder.mockResolvedValue('/code/shop')
    client.projects.inspectFolder.mockResolvedValue({ root: '/code/shop', remoteUrl: 'https://github.com/a/shop', matches: [] })
    const api = await renderHome()
    await userEvent.click(screen.getByRole('button', { name: 'Open folder…' }))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    expect((within(dialog).getByLabelText('Name') as HTMLInputElement).value).toBe('shop')
    expect((within(dialog).getByLabelText('Git URL') as HTMLInputElement).value).toBe('https://github.com/a/shop')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(api.openProject).toHaveBeenCalledWith('ws-new-1'))
    expect(client.projects.link).toHaveBeenCalledWith('ws-new-1', '/code/shop')
    expect(api.refresh).toHaveBeenCalled()
  })

  it('shows a git error under the action', async () => {
    client.git.pickFolder.mockResolvedValue('/tmp/x')
    client.projects.inspectFolder.mockRejectedValue(Object.assign(new Error('nope'), { code: 'not_a_repo' }))
    await renderHome()
    await userEvent.click(screen.getByRole('button', { name: 'Open folder…' }))
    expect(await screen.findByText('That folder is not a git repository.')).toBeTruthy()
  })

  it('Join opens the project of the invitation', async () => {
    client.acceptResult = ws('ws-b', 'Beta')
    const api = await renderHome()
    await userEvent.click(screen.getByRole('button', { name: 'Join with invitation…' }))
    await userEvent.type(screen.getByLabelText('Invitation token'), 'tok')
    await userEvent.click(screen.getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(api.openProject).toHaveBeenCalledWith('ws-b'))
    expect(client.acceptInvitation).toHaveBeenCalledWith('tok')
  })

  it('Join shows the server error', async () => {
    client.acceptInvitation.mockRejectedValue(new Error('invitation has expired'))
    await renderHome()
    await userEvent.click(screen.getByRole('button', { name: 'Join with invitation…' }))
    await userEvent.type(screen.getByLabelText('Invitation token'), 'tok')
    await userEvent.click(screen.getByRole('button', { name: 'Join' }))
    expect(await screen.findByText('invitation has expired')).toBeTruthy()
  })

  it('a double click on Create makes one project', async () => {
    let release: () => void = () => {}
    const spy = vi.spyOn(client, 'createWorkspace').mockImplementation(
      () => new Promise((resolve) => { release = () => resolve(ws('ws-x', 'X')) }),
    )
    await renderHome()
    await userEvent.click(screen.getByRole('button', { name: 'New project…' }))
    await userEvent.type(screen.getByLabelText('Name'), 'X')
    const create = screen.getByRole('button', { name: 'Create' })
    await userEvent.dblClick(create)
    release()
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
  })

  it('shows the notice once', async () => {
    const api = await renderHome({ notice: 'You no longer have access to Beta' })
    expect(screen.getByRole('status').textContent).toContain('You no longer have access to Beta')
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(api.clearNotice).toHaveBeenCalled()
  })

  it('says when there are no projects', async () => {
    client.sessionValue = { ...session(), workspaces: [] }
    await renderHome()
    expect(await screen.findByText('No projects yet')).toBeTruthy()
  })

  it('never says workspace or organization', async () => {
    await renderHome()
    await screen.findByRole('list', { name: 'Recent' })
    expect(document.body.textContent).not.toMatch(/workspace|organization/i)
  })
})
```

Si `FakeClient.git.pickFolder` o `projects.*` no son `vi.fn` con `mockResolvedValue`, se
declaran así en la tarea 4. Si `acceptInvitation` es un `vi.fn`, `mockRejectedValue` funciona.

Run: `cd frontend && npx vitest run src/views/Home.test.tsx` — FAIL.

- [ ] **Step 2: `ProjectDialogs.tsx`**

```tsx
import { useState, type FormEvent } from 'react'
import { client } from '../client'
import type { SessionWorkspace } from '../client/types'
import { Dialog } from './Dialog'

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That did not go through')

export function NewProjectDialog({
  initial,
  onClose,
  onCreated,
}: {
  initial?: { name?: string; repoUrl?: string }
  onClose: () => void
  onCreated: (ws: SessionWorkspace) => void | Promise<void>
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [repoUrl, setRepoUrl] = useState(initial?.repoUrl ?? '')
  const [branch, setBranch] = useState('main')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    setError(null)
    try {
      const ws = await client.createWorkspace({ name: name.trim(), repoUrl: repoUrl.trim() || null, defaultBranch: branch.trim() || 'main' })
      await onCreated(ws)
    } catch (err) {
      setError(message(err))
      setBusy(false)
    }
  }

  return (
    <Dialog label="New project" onClose={onClose}>
      <form className="admin-form" onSubmit={submit}>
        <h2>New project</h2>
        <label>
          Name
          <input autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Git URL
          <input value={repoUrl} placeholder="Optional" onChange={(e) => setRepoUrl(e.target.value)} />
        </label>
        <label>
          Default branch
          <input value={branch} onChange={(e) => setBranch(e.target.value)} />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" type="submit" disabled={busy || !name.trim()}>
            Create
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export function ChooseProjectDialog({
  projects,
  onClose,
  onChoose,
}: {
  projects: SessionWorkspace[]
  onClose: () => void
  onChoose: (id: string) => void
}) {
  return (
    <Dialog label="Choose a project" onClose={onClose}>
      <h2>Choose a project</h2>
      <p className="mute">This repository belongs to more than one project.</p>
      <ul className="project-choices">
        {projects.map((p) => (
          <li key={p.id}>
            <button className="btn" type="button" onClick={() => onChoose(p.id)}>
              <b>{p.name}</b>
              {p.repoUrl && <span className="mute"> {p.repoUrl}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
```

Un doble clic sobre `Create` manda dos `submit`; el segundo sale por `busy`. Como `setBusy`
es asíncrono, guardar además un `useRef(false)` (`busyRef`) que se pone en `true` antes del
`await` y es lo que se chequea primero.

- [ ] **Step 3: `Home.tsx`**

```tsx
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { client } from '../client'
import type { FolderInfo, RecentWorkspace, SessionWorkspace } from '../client/types'
import { ChooseProjectDialog, NewProjectDialog } from '../components/ProjectDialogs'
import { TerminalPanel } from '../components/TerminalPanel'
import { useSession } from '../store/session'
import { terminal } from '../store/terminal'
import { explain } from './LinkRepo'

type Action = 'open' | 'clone' | 'join'
type Dialogs =
  | { kind: 'new'; initial?: { name?: string; repoUrl?: string }; root?: string }
  | { kind: 'choose'; ids: string[]; root: string }
  | null

const folderName = (root: string) => root.split(/[\\/]/).filter(Boolean).pop() ?? ''

/** Home: what opens after sign-in, like VS Code's welcome page. */
export function Home() {
  const { session, openProject, refresh, notice, clearNotice } = useSession()
  const [recent, setRecent] = useState<RecentWorkspace[]>([])
  const [busy, setBusy] = useState<Action | null>(null)
  const busyRef = useRef(false)
  const [errors, setErrors] = useState<Partial<Record<Action, string>>>({})
  const [dialog, setDialog] = useState<Dialogs>(null)
  const [cloneUrl, setCloneUrl] = useState('')
  const [showClone, setShowClone] = useState(false)
  const [showJoin, setShowJoin] = useState(false)
  const [token, setToken] = useState('')

  useEffect(() => {
    client.projects.recent().then(setRecent, () => setRecent([]))
  }, [])

  const rows = useMemo(() => {
    const byId = new Map(session.workspaces.map((w) => [w.id, w]))
    const seen = new Set<string>()
    const out: { ws: SessionWorkspace; where: string }[] = []
    for (const r of recent) {
      const ws = byId.get(r.workspaceId)
      if (!ws || seen.has(ws.id)) continue
      seen.add(ws.id)
      out.push({ ws, where: r.missing ? 'Folder not found' : r.displayPath })
    }
    const rest = session.workspaces.filter((w) => !seen.has(w.id)).sort((a, b) => a.name.localeCompare(b.name))
    for (const ws of rest) out.push({ ws, where: 'Not on this computer' })
    return out
  }, [recent, session.workspaces])

  async function run(action: Action, fn: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(action)
    setErrors((e) => ({ ...e, [action]: undefined }))
    try {
      await fn()
    } catch (err) {
      setErrors((e) => ({ ...e, [action]: action === 'join' ? (err instanceof Error ? err.message : 'That did not work.') : explain(err) }))
    } finally {
      busyRef.current = false
      setBusy(null)
    }
  }

  async function openLinked(id: string, root: string) {
    await client.projects.link(id, root)
    openProject(id)
  }

  function route(info: FolderInfo) {
    if (info.matches.length === 1) return openLinked(info.matches[0], info.root)
    if (info.matches.length > 1) {
      setDialog({ kind: 'choose', ids: info.matches, root: info.root })
      return Promise.resolve()
    }
    setDialog({ kind: 'new', initial: { name: folderName(info.root), repoUrl: info.remoteUrl }, root: info.root })
    return Promise.resolve()
  }

  const openFolder = () =>
    run('open', async () => {
      const picked = await client.git.pickFolder()
      if (picked) await route(await client.projects.inspectFolder(picked))
    })

  const cloneRepo = (e: FormEvent) => {
    e.preventDefault()
    if (!cloneUrl.trim()) return
    void run('clone', async () => {
      const parent = await client.git.pickFolder()
      if (parent) await route(await client.projects.cloneTo(cloneUrl.trim(), parent))
    })
  }

  const join = (e: FormEvent) => {
    e.preventDefault()
    if (!token.trim()) return
    void run('join', async () => {
      const { workspace } = await client.acceptInvitation(token.trim())
      await refresh()
      openProject(workspace.id)
    })
  }

  return (
    <div className="home">
      <header className="home-head">
        <strong>teamup</strong>
      </header>
      {notice && (
        <div className="home-notice" role="status">
          {notice}
          <button className="btn" type="button" onClick={clearNotice}>
            Dismiss
          </button>
        </div>
      )}
      <div className="home-cols">
        <section className="home-start" aria-label="Start">
          <h2>Start</h2>
          <button className="home-action" type="button" disabled={busy !== null} onClick={() => setDialog({ kind: 'new' })}>
            New project…
          </button>
          <button className="home-action" type="button" disabled={busy !== null} onClick={() => void openFolder()}>
            Open folder…
          </button>
          {errors.open && <p className="form-error" role="alert">{errors.open}</p>}
          <button className="home-action" type="button" disabled={busy !== null} onClick={() => setShowClone(!showClone)}>
            Clone from Git URL…
          </button>
          {showClone && (
            <form className="admin-form" onSubmit={cloneRepo}>
              <label>
                Git URL
                <input value={cloneUrl} onChange={(e) => setCloneUrl(e.target.value)} />
              </label>
              <button className="btn" type="submit" disabled={busy !== null || !cloneUrl.trim()}>
                {busy === 'clone' ? 'Cloning…' : 'Clone'}
              </button>
            </form>
          )}
          {errors.clone && <p className="form-error" role="alert">{errors.clone}</p>}
          <button className="home-action" type="button" disabled={busy !== null} onClick={() => setShowJoin(!showJoin)}>
            Join with invitation…
          </button>
          {showJoin && (
            <form className="admin-form" onSubmit={join}>
              <label>
                Invitation token
                <input value={token} onChange={(e) => setToken(e.target.value)} />
              </label>
              <button className="btn" type="submit" disabled={busy !== null || !token.trim()}>
                Join
              </button>
            </form>
          )}
          {errors.join && <p className="form-error" role="alert">{errors.join}</p>}
          <button className="home-action" type="button" onClick={() => terminal.setMode('open')}>
            Open terminal
          </button>
        </section>
        <section className="home-recent">
          <h2>Recent</h2>
          {rows.length === 0 ? (
            <p className="mute">No projects yet</p>
          ) : (
            <ul aria-label="Recent">
              {rows.map(({ ws, where }) => (
                <li key={ws.id}>
                  <button type="button" className="home-project" onClick={() => openProject(ws.id)}>
                    <b>{ws.name}</b>
                    <span className="mute">{where}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <TerminalPanel />
      {dialog?.kind === 'new' && (
        <NewProjectDialog
          initial={dialog.initial}
          onClose={() => setDialog(null)}
          onCreated={async (ws) => {
            if (dialog.root) await client.projects.link(ws.id, dialog.root)
            await refresh()
            setDialog(null)
            openProject(ws.id)
          }}
        />
      )}
      {dialog?.kind === 'choose' && (
        <ChooseProjectDialog
          projects={session.workspaces.filter((w) => dialog.ids.includes(w.id))}
          onClose={() => setDialog(null)}
          onChoose={(id) => {
            const root = dialog.root
            setDialog(null)
            void run('open', () => openLinked(id, root))
          }}
        />
      )}
    </div>
  )
}
```

`Open terminal` con el panel colapsado y sin pestañas: `TerminalPanel` ya muestra su botón
para abrir una shell (6a); si no abre una pestaña sola, llamar además
`void terminal.openTab('shell')`. Verificar en la app.

`LinkRepo.tsx`: `export function explain(...)` (solo agregar `export`).

`index.css`: estilos de `.home` (fondo `var(--bg-deep)` o el token oscuro que ya exista,
alto completo, columnas `.home-cols` en grid de 2 que pasa a 1 bajo 720px), `.home-action`
(botón de texto ancho, alineado a la izquierda), `.home-project` (nombre + ruta en gris),
`.home-notice`, `.project-choices`, `.form-error`. Usar los tokens de color existentes del
archivo; no agregar colores nuevos.

- [ ] **Step 4: correr**

Run: `cd frontend && npx tsc -b && npx vitest run`
Expected: PASS.

- [ ] **Step 5: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): pantalla de Inicio con proyectos recientes y acciones (fase 10)"
```

---

### Task 7: frontend — selector de proyecto y Configuración

**Files:**
- Create: `frontend/src/components/ProjectSwitcher.tsx`, `frontend/src/views/Settings.tsx`
- Modify: `frontend/src/components/Sidebar.tsx`, `frontend/src/App.tsx`, `frontend/src/types.ts` (`View` suma `'settings'`), `frontend/src/views/Team.tsx` (sale `InviteForm`), `frontend/src/index.css`
- Modify: textos con "workspace" visibles al usuario en `frontend/src` (ver step 4)
- Test: `frontend/src/components/ProjectSwitcher.test.tsx`, `frontend/src/views/Settings.test.tsx`, `frontend/src/views/Team.test.tsx`

**Interfaces:**
- Consumes: `useSession()` (tarea 5), `NewProjectDialog` (tarea 6), `LinkRepo`,
  `client.updateWorkspace/listWorkspaceMembers/createInvitation/listInvitations/revokeInvitation`
  (tarea 4), `useDomain().workspaceRole` y `workspace.id` (tarea 5).
- Produces: `View = 'overview' | 'tasks' | 'project' | 'team' | 'activity' | 'settings'`.

- [ ] **Step 1: tests (fallan)**

`components/ProjectSwitcher.test.tsx`:

```tsx
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import { session } from '../test/builders'

describe('ProjectSwitcher', () => {
  it('lists the other projects and switches', async () => {
    const client = await freshClient()
    const base = session()
    client.sessionValue = { ...base, workspaces: [...base.workspaces, { ...base.workspaces[0], id: 'ws-2', name: 'Docs' }] }
    const { sessionApi } = await bootWorkspace({}, async () => {
      const { ProjectSwitcher } = await import('./ProjectSwitcher')
      return <ProjectSwitcher />
    }, { client })
    await userEvent.click(screen.getByRole('button', { name: /Workspace/ }))
    const menu = screen.getByRole('menu')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Docs' }))
    expect(sessionApi.openProject).toHaveBeenCalledWith('ws-2')
  })

  it('goes home and opens settings', async () => {
    const { sessionApi, store } = await bootWorkspace({}, async () => {
      const { ProjectSwitcher } = await import('./ProjectSwitcher')
      return <ProjectSwitcher />
    })
    await userEvent.click(screen.getByRole('button', { name: /Workspace/ }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Settings' }))
    await waitFor(() => expect(store.view).toBe('settings'))
    await userEvent.click(screen.getByRole('button', { name: /Workspace/ }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Back to Home' }))
    expect(sessionApi.goHome).toHaveBeenCalled()
  })
})
```

(El nombre del proyecto en los builders es `Workspace`: el botón lo muestra. Si
`bootWorkspace` no expone `view` en el store, usar `store.view` del dominio tal como lo
devuelve `useWorkspace()`.)

`views/Settings.test.tsx`:

```tsx
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import { user } from '../test/builders'

async function bootSettings(role: 'owner' | 'member' = 'owner') {
  const client = await freshClient()
  client.members = [{ user: user('user-1'), role }, { user: user('user-2'), role: 'member' }]
  client.invitations = [{ id: 'inv-old', email: 'old@example.com', role: 'member', invitedBy: 'user-1',
    createdAt: '2026-09-01T00:00:00Z', expiresAt: '2026-09-08T00:00:00Z', expired: true }]
  const booted = await bootWorkspace({}, async () => {
    const { Settings } = await import('./Settings')
    return <Settings />
  }, { client, role })
  return { ...booted, client }
}

describe('Settings', () => {
  it('lets an admin edit the project', async () => {
    const { client, sessionApi } = await bootSettings('owner')
    const name = screen.getByLabelText('Name') as HTMLInputElement
    await userEvent.clear(name)
    await userEvent.type(name, 'Shop')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(client.updateWorkspace).toHaveBeenCalledWith('ws-1', { name: 'Shop', repoUrl: null, defaultBranch: 'main' }))
    expect(sessionApi.refresh).toHaveBeenCalled()
  })

  it('shows the server error under the form', async () => {
    const { client } = await bootSettings('owner')
    client.updateWorkspace.mockRejectedValueOnce(new Error('defaultBranch must be 1 to 200 characters without spaces'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('defaultBranch must be 1 to 200 characters without spaces')).toBeTruthy()
  })

  it('is read-only for a member and hides invitations', async () => {
    await bootSettings('member')
    expect((screen.getByLabelText('Name') as HTMLInputElement).readOnly).toBe(true)
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Invitations' })).toBeNull()
  })

  it('lists members with their role', async () => {
    await bootSettings('owner')
    const members = await screen.findByRole('list', { name: 'Members' })
    await waitFor(() => expect(within(members).getAllByRole('listitem')).toHaveLength(2))
    expect(within(members).getByText('owner')).toBeTruthy()
  })

  it('invites, shows the token once, lists and revokes', async () => {
    const { client } = await bootSettings('owner')
    expect(await screen.findByText('Expired')).toBeTruthy()
    await userEvent.type(screen.getByLabelText('Email'), 'bob@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Create invitation' }))
    expect(await screen.findByText('token-bob@example.com')).toBeTruthy()
    expect(client.createInvitation).toHaveBeenCalledWith('ws-1', 'bob@example.com', 'member')
    const pending = screen.getByRole('list', { name: 'Pending invitations' })
    await waitFor(() => expect(within(pending).getByText('bob@example.com')).toBeTruthy())
    await userEvent.click(within(pending).getAllByRole('button', { name: 'Revoke' })[0])
    await waitFor(() => expect(within(pending).queryByText('bob@example.com')).toBeNull())
    expect(client.revokeInvitation).toHaveBeenCalledWith('ws-1', 'inv-bob@example.com')
  })

  it('never says workspace or organization', async () => {
    await bootSettings('owner')
    await screen.findByRole('list', { name: 'Members' })
    expect(document.body.textContent).not.toMatch(/workspace|organization/i)
  })
})
```

`views/Team.test.tsx`: borrar los tests de `InviteForm` (si los hay) y agregar uno que
verifique que Team ya no muestra `Create invitation`.

Si `bootWorkspace` usa `role` para `session.workspaces[0].role` y `orgs[0].role` (los dos), el
rol del proyecto ya llega. `user()` está en `test/builders.ts`; si no se exporta,
exportarlo. El `name` del test de "never says" depende de que el `<Probe>` de
`bootWorkspace` no imprima "Workspace": cambiar el nombre del proyecto en `snapshotDTO` y
`session()` a `'Project'` sería tocar muchos tests, así que en ese test usar
`screen.getByTestId('settings')` (el `<section data-testid="settings">` de la vista) y mirar
solo su `textContent`.

Run: `cd frontend && npx vitest run src/components/ProjectSwitcher.test.tsx src/views/Settings.test.tsx` — FAIL.

- [ ] **Step 2: `ProjectSwitcher.tsx`**

```tsx
import { useEffect, useRef, useState } from 'react'
import { useSession } from '../store/session'
import { useDomain } from '../store/workspace'
import { NewProjectDialog } from './ProjectDialogs'

/** The project name at the top of the sidebar: switch project, new project, settings, Home. */
export function ProjectSwitcher() {
  const { session, openProject, goHome, refresh } = useSession()
  const { workspace, openView } = useDomain()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const others = session.workspaces.filter((w) => w.id !== workspace.id).sort((a, b) => a.name.localeCompare(b.name))
  const pick = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }

  return (
    <div className="project-switcher" ref={box}>
      <button className="project-switcher-btn" type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>{workspace.name}</b>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div className="project-menu" role="menu">
          {others.map((w) => (
            <button key={w.id} role="menuitem" aria-label={w.name} type="button" onClick={pick(() => openProject(w.id))}>
              {w.name}
              {/* Same-named projects stay apart by their repository. */}
              {w.repoUrl && <span className="mute"> {w.repoUrl}</span>}
            </button>
          ))}
          {others.length > 0 && <hr />}
          <button role="menuitem" type="button" onClick={pick(() => setCreating(true))}>
            New project…
          </button>
          <button role="menuitem" type="button" onClick={pick(() => openView('settings'))}>
            Settings
          </button>
          <button role="menuitem" type="button" onClick={pick(() => goHome())}>
            Back to Home
          </button>
        </div>
      )}
      {creating && (
        <NewProjectDialog
          onClose={() => setCreating(false)}
          onCreated={async (ws) => {
            await refresh()
            setCreating(false)
            openProject(ws.id)
          }}
        />
      )}
    </div>
  )
}
```

`Sidebar.tsx`: renderizar `<ProjectSwitcher />` como primer hijo de `<aside className="sidebar">`.

- [ ] **Step 3: `Settings.tsx`**

```tsx
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { client } from '../client'
import type { OrgMember, PendingInvitation } from '../client/types'
import type { OrgRole } from '../domain/types'
import { useSession } from '../store/session'
import { useDomain } from '../store/workspace'
import { LinkRepo } from './LinkRepo'

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That did not go through')

export function Settings() {
  const { workspace, workspaceRole, gitFolder } = useDomain()
  const canAdmin = workspaceRole === 'owner' || workspaceRole === 'admin'
  return (
    <section className="settings" data-testid="settings">
      <h1>Settings</h1>
      <ProjectForm key={workspace.id} canAdmin={canAdmin} />
      <ThisComputer folder={gitFolder} />
      <Members workspaceId={workspace.id} />
      {canAdmin && <Invitations workspaceId={workspace.id} canInviteOwners={workspaceRole === 'owner'} />}
    </section>
  )
}

function ProjectForm({ canAdmin }: { canAdmin: boolean }) {
  const { workspace } = useDomain()
  const { session, refresh } = useSession()
  const meta = session.workspaces.find((w) => w.id === workspace.id)
  const [name, setName] = useState(meta?.name ?? workspace.name)
  const [repoUrl, setRepoUrl] = useState(meta?.repoUrl ?? '')
  const [branch, setBranch] = useState(meta?.defaultBranch ?? 'main')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      await client.updateWorkspace(workspace.id, { name: name.trim(), repoUrl: repoUrl.trim() || null, defaultBranch: branch.trim() })
      await refresh()
      setSaved(true)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="admin-form" onSubmit={submit}>
      <h2>Project</h2>
      <label>
        Name
        <input value={name} readOnly={!canAdmin} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Git URL
        <input value={repoUrl} readOnly={!canAdmin} onChange={(e) => setRepoUrl(e.target.value)} />
      </label>
      <label>
        Default branch
        <input value={branch} readOnly={!canAdmin} onChange={(e) => setBranch(e.target.value)} />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {saved && <p className="mute">Saved</p>}
      {canAdmin && (
        <button className="btn primary" type="submit" disabled={busy || !name.trim()}>
          Save
        </button>
      )}
    </form>
  )
}
```

`ThisComputer` muestra la ruta (`folder.status === 'ready' && folder.folder.state !== 'none'`
→ ruta, si no `Not linked`) y un botón `Change folder…` que abre `<LinkRepo missing={false}
onCancel={…} />` en línea (mismo uso que en Project). Usar la forma real del estado de la
carpeta del dominio (`gitFolder` o como se llame en `useDomain`; buscarla en
`views/Project.tsx`).

`Members` carga `client.listWorkspaceMembers(workspaceId)` en un `useEffect` y pinta
`<ul aria-label="Members">` con `<li>` nombre (`displayName`) + `<span className="mute">{role}</span>`.

`Invitations`:

```tsx
function Invitations({ workspaceId, canInviteOwners }: { workspaceId: string; canInviteOwners: boolean }) {
  const [pending, setPending] = useState<PendingInvitation[]>([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<OrgRole>('member')
  const [token, setToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    client.listInvitations(workspaceId).then(setPending, (err) => setError(message(err)))
  }, [workspaceId])
  useEffect(load, [load])

  async function invite(e: FormEvent) {
    e.preventDefault()
    if (busy || !email.trim()) return
    setBusy(true)
    setError(null)
    try {
      const created = await client.createInvitation(workspaceId, email.trim(), role)
      setToken(created.token)
      setEmail('')
      load()
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    try {
      await client.revokeInvitation(workspaceId, id)
      load()
    } catch (err) {
      setError(message(err))
    }
  }

  return (
    <div className="settings-invitations">
      <h2>Invitations</h2>
      <form className="admin-form" onSubmit={invite}>
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Role
          <select value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
            <option value="member">member</option>
            <option value="admin">admin</option>
            <option value="guest">guest</option>
            {canInviteOwners && <option value="owner">owner</option>}
          </select>
        </label>
        <button className="btn" type="submit" disabled={busy || !email.trim()}>
          Create invitation
        </button>
      </form>
      {token && (
        <div className="invite-token">
          <code>{token}</code>
          <button className="btn" type="button" onClick={() => void navigator.clipboard?.writeText(token)}>
            Copy
          </button>
          <p className="mute">Share this token; it is shown only once.</p>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <ul aria-label="Pending invitations">
        {pending.map((inv) => (
          <li key={inv.id}>
            <span>{inv.email}</span>
            <span className="mute"> {inv.role}</span>
            <span className="mute"> {inv.expired ? 'Expired' : `Expires ${new Date(inv.expiresAt).toLocaleDateString()}`}</span>
            <button className="btn" type="button" onClick={() => void revoke(inv.id)}>
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
```

`App.tsx`: `{view === 'settings' && <Settings />}` (memo como el resto) y `label('settings')`
→ `'Settings'`. El crumb del título ya muestra `workspace.name`.

`Team.tsx`: borrar `InviteForm`, `canAdmin` si queda sin uso, y los imports que sobren.

- [ ] **Step 4: textos**

Run: `cd frontend && grep -rn -i "workspace\|organization" src --include='*.tsx' | grep -v test | grep -v "import\|useWorkspace\|Workspace[A-Z]\|workspace\.\|workspaceId\|WorkspaceProvider\|//\|/\*\|\*"`

Cada texto visible que aparezca (atributos `aria-label`, `title`, contenido JSX, toasts,
`message` de errores mostrados, `NO_WORKSPACE`) pasa a "project". Revisar también
`index.html` (`<title>`) y `LinkRepo` ("Link this workspace…" → "Link this project…").

- [ ] **Step 5: correr**

Run: `cd frontend && npx tsc -b && npx vitest run`
Expected: PASS.

- [ ] **Step 6: commit**

```bash
git add frontend
git commit -m "feat(frontend): selector de proyecto y pantalla de Configuración (fase 10)"
```

---

### Task 8: docs, verificación completa y app

**Files:**
- Modify: `docs/ROADMAP.md`, `docs/PENDIENTES.md`

- [ ] **Step 1: docs**

`docs/ROADMAP.md`, `### Fase 10 — Configuración`: agregar al final
"✅ Hecha. Inicio de proyectos estilo VS Code, crear y cambiar proyectos desde la app,
invitaciones por proyecto (al aceptar entrás al proyecto) y Configuración (proyecto, carpeta,
miembros, invitaciones). La org quedó oculta. Pasa a la 10b: roles y bajas de miembros,
transferir y borrar grupos, borrar proyectos."

`docs/PENDIENTES.md`: marcar `[x]` "Creación de workspaces" (sección 2) e "Invitación sin
acceso al workspace" (sección 3) con "resuelto en fase 10"; agregar en la sección 3 un
bloque "Anotados al cerrar la fase 10" con los menores de la revisión final (se completa
después de la revisión).

- [ ] **Step 2: verificación completa**

```bash
cd server && go vet ./... && go test ./... && set -a && source ../.env && set +a && TEAMUP_TEST_DB_URL="$TEAMUP_DB_URL" go test ./...
cd ../desktop && go vet ./... && go test ./...
cd ../frontend && npx tsc -b && npx vitest run && npx eslint src
```

Expected: todo PASS.

- [ ] **Step 3: app**

Reiniciar el server (aplica la migración 00007), reconstruir el frontend y relanzar la
desktop:

```bash
desktop/scripts/build-frontend.sh
```

Prueba manual: la app abre en Inicio; crear un proyecto; Open folder sobre la clone de
teamup (abre el proyecto del seed si su `repoUrl` coincide, o propone crearlo); cambiar de
proyecto desde el selector con una terminal abierta (pide confirmación); editar el nombre en
Settings; crear una invitación y revocarla; Back to Home.

- [ ] **Step 4: commit**

```bash
git add docs
git commit -m "docs: roadmap y pendientes con la fase 10 hecha"
```

# Worktrees — plan de implementación

> **Para quien ejecuta:** SUB-SKILL REQUERIDA: superpowers:subagent-driven-development (recomendada) o superpowers:executing-plans, tarea por tarea. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** cada tarea se trabaja en su propio worktree aislado; Work on this la reclama al instante y el equipo ve, por worktree, quién trabaja en qué.

**Arquitectura:** Go crea y lista worktrees con la CLI de git; lo que git no guarda (nombre visible, tarea) va en SQLite local. Cada pestaña de terminal sabe su worktree, y el worktree de la pestaña activa es el contexto de Git. El equipo se entera por una lista `worktrees` en el frame `presence`, efímero. El reclamo durable son los ops `task.assign` y `task.update`, que ya existen.

**Tecnología:** Go + go-git v5.19 + git CLI, SQLite local (`localstore`), hub WS del server, React/TS, vitest.

**Spec:** `docs/superpowers/specs/2026-10-31-worktrees-design.md`

## Restricciones globales

- `shared/api.md` y `shared/entities.md` son normativos: los cambios de presencia y la tabla nueva van ahí, en la misma tarea que el código.
- Sin ops ni endpoints nuevos: `task.assign`, `task.update` y el frame `presence`. Nada de worktrees en Postgres.
- Componentes solo en `frontend/src/shared/components`, con `Dialog`, `Button`, `SideSection` y `CliMenu`. Sin CSS de sobreescritura. UI mínima.
- Textos de la UI en inglés, como el resto: `Worktrees`, `Team worktrees`, `New worktree`, `Rename`, `Link to task`, `Remove`, `main` con etiqueta `primary`.
- Aviso de compañero (inglés, sin pronombres): `Ana is already working on #42 in a worktree (task-42-login). You can go ahead; you will join as an assignee.`, botones `Create my worktree` y `Cancel`.
- Aviso de tarea terminada: `Task done · Remove worktree?`. Nunca se borra solo.
- Ubicación: `<padre del clon>/<repo>.worktrees/<slug del nombre>`.
- Rama nueva: parte de `origin/<rama por defecto>` tras `git fetch`; sin red, de la rama por defecto local. Nunca de lo que tenga checkouteado el principal.
- Nunca `git worktree add --force` ni mover el principal de rama.

**[Ajustes del plan al spec, se corrigen en el spec en la tarea 7]**
- El spec dice que go-git no soporta worktrees. Lo comprobé el 2026-11-02: `gitsvc.Open` sobre un worktree enlazado **abre sin error pero queda roto** (`HEAD` no encontrado, cero ramas, `Status` ve todo como agregado). Con `PlainOpenOptions.EnableDotGitCommonDir: true` funciona y la suite de `gitsvc` sigue en verde. Crear sigue siendo con la CLI.
- Work on this con worktree existente abre siempre una pestaña nueva con el prompt (la sub-viñeta del spec), no solo lo enfoca. Cambia el test `with a live tab it focuses it instead of opening another`.
- Si falla crear el worktree, no hay "Open anyway": abriría el agente en otro directorio, y eso es un anti-objetivo. Queda `Retry` y `Cancel`.
- Una rama ya checkouteada en **cualquier** worktree (no solo el principal) cuenta como el worktree de esa tarea, porque git no deja checkoutearla dos veces.
- Si la rama existe local y también en `origin`, se usa la local; el `pull` queda en manos del usuario. Mover una rama local con trabajo no es seguro.

## Foco de revisión

1. **Carpeta borrada a mano** (`rm -rf` de un worktree): desaparece de la lista, no se pueden abrir terminales ahí, y crear otro con el mismo nombre funciona porque se corre `git worktree prune` antes de `add`. Test en tareas 1 y 2.
2. **Rama ocupada:** la rama de la tarea ya está en el principal o en un suelto: se reusa ese worktree, sin error y sin `--force`. Test en tarea 5.
3. **Eliminar con terminales abiertas o cambios:** avisa cuántos cambios y commits hay, y qué pestañas se cierran; solo fuerza con confirmación; si era el contexto de Git, vuelve al principal. Test en tareas 2, 3 y 6.
4. **Sin `origin`, sin red o worktree en HEAD desprendido:** crear funciona desde la rama por defecto local, y un worktree sin rama se lista con `branch` vacío y muestra su sha corto. Test en tareas 1 y 2.
5. **Entradas raras:** nombres `../x`, `Login!` y `login` (mismo slug, queda `login-2`), carpeta padre sin permisos (error legible), y presencia de un cliente viejo o con basura en `worktrees` (se descarta, y "working" cae a `currentTaskId`). Test en tareas 2 y 4.

---

### Tarea 1: `gitsvc` sobre worktrees enlazados

**Archivos:**
- Crear: `desktop/internal/gitsvc/worktree.go`, `desktop/internal/gitsvc/worktree_test.go`
- Modificar: `desktop/internal/gitsvc/open.go`, `desktop/internal/gitsvc/service.go` (`fingerprint`), `desktop/internal/gitsvc/open_test.go`

**Interfaces:**
- Produce:
  - `type Worktree struct { Path, Branch, Head string; Main bool }`
  - `(s *Service) Worktrees(ctx) ([]Worktree, error)`: `git worktree list --porcelain`, principal primero, sin entradas `prunable`.
  - `(s *Service) AddWorktree(ctx, path, branch, start string) error`: `start` vacío usa la rama existente; si no, `-b branch path start`. Corre `git worktree prune` antes.
  - `(s *Service) RemoveWorktree(ctx, path string, force bool) error`
  - `(s *Service) HasRemoteBranch(ctx, name string) bool`, `(s *Service) HasBranch(ctx, name string) bool`
  - `type WorktreeChanges struct { Uncommitted, Unpushed int }` y `(s *Service) Changes(ctx) (WorktreeChanges, error)`: `status --porcelain` y `rev-list --count HEAD --not --remotes`, sobre el Service abierto en ese worktree.

- [ ] **Paso 1: tests que fallan** en `worktree_test.go`, con un repo real creado con la CLI y un worktree en `<repo>.worktrees/x`:
  - `TestOpenLinkedWorktreeSeesItsBranch`: `CurrentBranch == "feat"`, `Head` no vacío, `Branches` trae `main` y `feat`, y `Status` solo lista el archivo nuevo sin `Staged`.
  - `TestOpenLinkedWorktreeWithWorktreeConfig`: con `git config extensions.worktreeConfig true`, abrir el worktree enlazado funciona igual.
  - `TestWorktreesListsMainFirst`; `TestWorktreesDetachedHasNoBranch`: `Branch == ""` y `Head` lleno.
  - `TestAddWorktreeNewAndExistingBranch`; `TestAddWorktreeAfterFolderDeleted` (Foco 1): `os.RemoveAll` y `AddWorktree` con el mismo path funciona.
  - `TestRemoveWorktreeRefusesDirtyWithoutForce` (borra el directorio con `force`, nunca la rama).
  - `TestChangesCountsBoth`: un archivo sin commitear y un commit sin push da `{1, 1}`.
  - `TestFingerprintChangesWithIndexInWorktree`: `git add` en el worktree cambia `indexMod`.
- [ ] **Paso 2:** `cd desktop && go test ./internal/gitsvc/ -run 'Worktree|Linked|Changes|Fingerprint'` falla.
- [ ] **Paso 3:** `openRepo` con `EnableDotGitCommonDir: true`. Para `extensions.worktreeConfig` en un worktree enlazado, `findDotGitDir` deja de rendirse ante un archivo `.git`: lee `gitdir:` y `commondir`, y arma la storage con `dotgit.NewRepositoryFilesystem` envuelta en `worktreeConfigStorage`.
- [ ] **Paso 4:** `fingerprint` usa `git rev-parse --git-path index`, o el `gitdir:` del archivo `.git`, en lugar de `.git/index`.
- [ ] **Paso 5:** implementar `worktree.go` con `s.run`, `gitFailure` y `s.wmu`.
- [ ] **Paso 6:** `go test -race ./internal/gitsvc/` en verde. Commit `feat(worktrees): gitsvc lee y administra worktrees enlazados`.

### Tarea 2: tabla local y API del bridge

**Archivos:**
- Crear: `desktop/internal/bridge/worktrees.go`, `desktop/internal/bridge/worktrees_test.go`
- Modificar: `desktop/internal/localstore/{store,sqlite,sqlite_test}.go`, `desktop/internal/shell/bridgeshim.go`, `desktop/internal/bridge/bridge_test.go` (lista de métodos), `shared/entities.md`

**Interfaces:**
- Produce (localstore, migración nueva; tabla `device_worktrees (workspace_id text not null, path text not null, name text not null, task_id text, created_at text not null, primary key (workspace_id, path))`):
  - `LocalWorktree{WorkspaceID, Path, Name, TaskID string; CreatedAt time.Time}`
  - `LocalWorktrees(ctx, workspaceID) ([]LocalWorktree, error)`, `SaveLocalWorktree(ctx, w) error` (upsert), `DeleteLocalWorktree(ctx, workspaceID, path) error`
  - `ClaimOwner` también vacía la tabla: los ids de tarea son de la cuenta anterior.
- Produce (bridge, métodos bound; agregarlos al shim y a `TestMethodSetMatchesBridgeApi`):
  - `WorktreeDTO` JSON: `{path, name, branch, head, taskId?, main}`.
  - `WorktreeList() ([]WorktreeDTO, error)`: vacío si no hay clon. Reconcilia `git worktree list` con la tabla: filas sin directorio se borran; los externos aparecen como sueltos con el nombre de su carpeta. El principal se llama como su rama, o `main` si está desprendido.
  - `WorktreeCreate(inputJSON string) (WorktreeDTO, error)` con `{name, branch, base?, taskId?}`.
  - `WorktreeRename(path, name string) error`, `WorktreeLink(path, taskID string) error`: `bad_request` sobre el principal.
  - `WorktreeChanges(path string) (gitsvc.WorktreeChanges, error)`, `WorktreeRemove(path string, force bool) error`: `bad_request` sobre el principal o un path que no está en la lista.

Reglas de `WorktreeCreate`: `git fetch` (un fallo no corta). Si `HasBranch` → rama existente. Si `HasRemoteBranch` → `-b branch origin/branch`. Si no → `-b branch` desde `base`, o `origin/<DefaultBase>`, o `<DefaultBase>` local. Slug del nombre: minúsculas, `[^a-z0-9._-]+` → `-`, sin puntos ni guiones en los extremos; vacío → `worktree`; carpeta ocupada → `-2`, `-3`…

- [ ] **Paso 1: tests de localstore que fallan**: guardar, listar, renombrar por upsert y borrar; `TestAnotherAccountStartsWithNoWorktrees`.
- [ ] **Paso 2:** implementar y documentar la tabla en `shared/entities.md` junto a `assignment_cursor`.
- [ ] **Paso 3: tests del bridge que fallan** (`gitBridge` con repo real y un `origin` bare):
  - `TestWorktreeCreateNewBranchStartsFromOriginDefault`: con el principal en otra rama, el worktree parte de `origin/main`.
  - `TestWorktreeCreateWithoutOriginUsesLocalDefault`, `TestWorktreeCreateSharedBranchUsesRemote`, `TestWorktreeCreateExistingLocalBranch` (Foco 4).
  - `TestWorktreeCreateSlugs` (Foco 5): `../x` queda dentro de `<repo>.worktrees`, y `Login!` + `login` da `login` y `login-2`.
  - `TestWorktreeCreateUnwritableParent` (Foco 5): carpeta padre `0o500` da un error `worktree_failed` con el mensaje de git.
  - `TestWorktreeListReconciles` (Foco 1): borrar la carpeta saca la fila; un `git worktree add` externo aparece como suelto.
  - `TestWorktreeMainCannotBeRenamedLinkedOrRemoved`; `TestWorktreeRemoveDirtyNeedsForce` (Foco 3); `TestWorktreeRemoveKeepsTheBranch`.
- [ ] **Paso 4:** implementar `worktrees.go`. Un `*gitsvc.GitError` sin código propio sale como `worktree_failed`.
- [ ] **Paso 5:** `go test -race ./internal/bridge/ ./internal/localstore/ ./internal/shell/` en verde. Commit `feat(worktrees): tabla local y API del bridge`.

### Tarea 3: terminales en su worktree y contexto de Git

**Archivos:**
- Modificar: `desktop/internal/bridge/terminal.go`, `desktop/internal/bridge/git.go` (`linked`, `setActive`, `linkTo`), `desktop/internal/bridge/worktrees.go`, `desktop/internal/termsvc/termsvc.go`, tests de ambos, `frontend/src/client/{types,bridgeClient}.ts`, `frontend/src/test/fakeClient.ts`, `frontend/src/store/terminal.ts`, `shared/api.md`

**Interfaces:**
- Consume: `WorktreeList` (tarea 2).
- Produce:
  - `TerminalOpen(cli, taskID string, taskSeq int, prompt string, cols, rows int, worktree string)`: `worktree` vacío es el principal. Un path que no está en la lista da `bad_request`: el agente de una tarea no escribe en cualquier carpeta. Sin carpeta da el aviso que ya existe.
  - `termsvc.OpenOptions.Worktree` e `Info.Worktree` (JSON `worktree`, omitido si vacío): el path del worktree; el principal lleva su path; sin clon, vacío.
  - `WorktreeSelect(path string) error` (bound): el contexto de Git. `linked` abre ese path si sigue en disco; si no, cae al principal. `""` es el principal. `setActive` y `linkTo` lo limpian.
  - TS: `TerminalInfo.worktree?: string`; `client.terminal.open(cli, cols, rows, task?, worktree?)`; `client.worktrees: { list(); create(input); rename(path, name); link(path, taskId); changes(path); remove(path, force); select(path) }` con `type Worktree = { path: string; name: string; branch: string; head: string; taskId?: string; main: boolean }`.
  - `terminal.openTab(cli, cols, rows, task, name, worktree?)`; selector `activeWorktree(s: TerminalState): string` (string para que no re-renderice con la salida).

- [ ] **Paso 1: tests que fallan**:
  - `TestTerminalOpenInAWorktree`: `pwd` en la pestaña da el path, e `Info.Worktree` lo trae (también en `TerminalList`).
  - `TestTerminalOpenRefusesAFolderOutsideTheList`, `TestTerminalOpenInARemovedWorktree` (Foco 1).
  - `TestWorktreeSelectMovesGitToThatWorktree`: `GitStatus` y `WorkspaceFolder.branch` son los del worktree; `GitCheckout` no mueve al principal.
  - `TestSelectedWorktreeRemovedFallsBackToMain` (Foco 3); `TestScanPushesSeesPushFromWorktree`: un push desde el worktree produce un `git.push`.
  - `bridgeClient.test.ts`: `open` pasa `worktree`, y `client.worktrees.*` llega a los métodos del bridge. `terminal.test.ts`: `activeWorktree` da el de la pestaña activa, y `''` sin pestañas.
- [ ] **Paso 2:** fallan; implementar; actualizar la sección de terminal en `shared/api.md` (`worktree` en `TerminalInfo`).
- [ ] **Paso 3:** `go test -race ./internal/bridge/ ./internal/termsvc/` y `npx tsc -b && npx vitest run` en verde. Commit `feat(worktrees): terminales y contexto de Git por worktree`.

### Tarea 4: el equipo ve los worktrees

**Archivos:**
- Crear: `frontend/src/lib/worktrees.ts`, `frontend/src/lib/worktrees.test.ts`
- Modificar: `shared/api.md` (frame `presence`, sección de terminal), `shared/entities.md` (Presence), `server/internal/domain/entities.go`, `server/internal/ws/hub.go`, `server/internal/ws/*_test.go`, `frontend/src/domain/types.ts`, `frontend/src/types.ts`, `frontend/src/client/types.ts`, `frontend/src/store/selectors.ts`, `frontend/src/store/workspace.tsx` (publicar), `frontend/src/store/working.ts`, `frontend/src/shared/components/{TaskRow,WorkOnThis,Sidebar}.tsx`

**Interfaces:**
- Produce:
  - `domain.PresenceWorktree{Name, Branch string; TaskID *string; Working bool}` con JSON `{name, branch, taskId?, working}`, y `Presence.Worktrees []PresenceWorktree` (`omitempty`). El hub se queda con hasta **20** entradas y nombre y rama hasta **200** caracteres; lo que no sea objeto se descarta.
  - TS: `PresenceWorktree` en `Presence`, `PresenceInput` y `Member.worktrees`.
  - `lib/worktrees.ts`:
    - `presenceWorktrees(list: Worktree[], tabs: TerminalTab[]): PresenceWorktree[]`: `working` si hay una pestaña viva con `cli` o `taskId`, igual que la señal de "Working now".
    - `worksOn(member: Member, taskId: string): boolean`: `worktrees[].working` con esa tarea, o `state === 'working' && currentTaskId === taskId` para clientes viejos.
    - `othersOnTask(members: Member[], me: string, taskId: string): { member: Member; branch: string }[]`
    - `teamWorktrees(members: Member[]): TeamWorktree[]` con `TeamWorktree = { member: Member; name: string; branch: string; taskId?: string; status: 'working' | 'idle' | 'loose'; sameTask: boolean }`.

- [ ] **Paso 1: tests del hub que fallan**: `TestPresenceCarriesWorktrees`, `TestPresenceWithoutWorktreesStillWorks`, `TestPresenceDropsJunkWorktrees` (no-lista, entradas no-objeto) y `TestPresenceCapsWorktrees` (Foco 5).
- [ ] **Paso 2:** implementar en el hub y actualizar `shared/api.md` y `shared/entities.md`. `cd server && go test ./...` en verde.
- [ ] **Paso 3: tests que fallan** en `worktrees.test.ts`: `working` por pestaña con agente, tarea o shell suelto; `worksOn` con varias tareas a la vez y el respaldo a `currentTaskId`; `sameTask` solo con dos personas en la misma tarea; `status` `loose` sin tarea. En `workspace.test.tsx`: la presencia publicada lleva `worktrees`, y cambia al abrir una pestaña.
- [ ] **Paso 4:** implementar. `TaskRow`, `WorkingOnThis` y "Working now" leen con `worksOn`. La publicación depende de una clave string, para no re-renderizar con la salida de la terminal.
- [ ] **Paso 5:** `npx tsc -b && npx vitest run` en verde. Commit `feat(worktrees): presencia con la lista de worktrees`.

### Tarea 5: Work on this reclama y trabaja en su worktree

**Archivos:**
- Crear: `frontend/src/store/worktrees.ts`, `frontend/src/store/worktrees.test.ts`
- Modificar: `frontend/src/store/workOnTask.ts`, `frontend/src/store/workspace.tsx` (acción `claim-task`, cargar y seleccionar), `frontend/src/shared/components/WorkOnThis.tsx`, `frontend/src/views/TaskDetail.test.tsx` (hoy cubre Work on this)

**Interfaces:**
- Consume: `client.worktrees`, `terminal.openTab` (tarea 3); `othersOnTask` (tarea 4).
- Produce:
  - `store/worktrees.ts`, store externo como `store/terminal.ts`: `worktrees.reload()`, `create(input)`, `rename(path, name)`, `link(path, taskId)`, `remove(path, force)`, `useWorktrees()`, `mineForTask(list, taskId, branch): Worktree | undefined` (por `taskId`, luego por rama).
  - Acción `{ type: 'claim-task'; taskId: string }`: `task.assign` si no estoy en `task.participantIds` y `task.update {status: 'in_progress'}` si está en `backlog`, en un solo `mutate`. No navega, a diferencia de `assign`.
  - `useWorkOnTask(task: Task | null)` devuelve `{ start(cli), busy, error, retry, dismiss, warning, proceed, cancelWarning }` con `warning: { name: string; seq: number; branch: string } | null`.
  - En `workspace.tsx`: `worktrees.reload()` al cargar el proyecto, y un efecto sobre `activeWorktree` que llama `client.worktrees.select(path)` y luego `reloadGit()`.

Flujo de `start(cli)`: sin clon, reclama y abre sin rama, como hoy. Con clon: `target = task.branch ?? branchFor(seq, title)`; `mineForTask` lo encuentra → reclama y abre pestaña nueva con el prompt ahí. Si no: `othersOnTask` no vacío → `warning` y espera `proceed`. Después crea con `{name: target, branch: target, taskId}`, guarda `task.branch` si era nueva, reclama y abre. Un worktree encontrado por rama y sin `taskId` se liga con `worktrees.link`.

- [ ] **Paso 1: tests que fallan**:
  - `creates a worktree on the task branch and opens the agent there`: `create` con la rama, `terminal.open` con el path, sin `git.checkout`.
  - `claims: assigns me and moves backlog to in progress`; `claiming twice sends nothing new`; `does not move a task already in review`.
  - `an existing worktree of mine opens a new tab with the prompt`.
  - `a branch already on the primary uses the primary` (Foco 2): sin `create` y sin `checkout`.
  - `a branch on a loose worktree links it and uses it` (Foco 2).
  - `warns when a teammate has a worktree for the task` con el texto exacto; `Cancel` no crea ni reclama; `Create my worktree` crea en `task.branch` y me asigna.
  - `without a clone it claims and opens with no branch`.
  - `a failed create shows the error, opens nothing, and Retry tries again`.
  - `the active tab decides the git context`: cambiar de pestaña llama `select` y recarga Git.
- [ ] **Paso 2:** fallan; implementar. `WorkOnThis` muestra siempre `CliMenu` y el aviso con `Dialog`; reemplazar el test de `with a live tab it focuses it`.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(worktrees): Work on this reclama la tarea y usa su worktree`.

### Tarea 6: sección Worktrees del sidebar

**Archivos:**
- Crear: `frontend/src/shared/components/WorktreeList.tsx`, `WorktreeList.test.tsx`, `WorktreeDialogs.tsx`, `WorktreeDialogs.test.tsx`
- Modificar: `frontend/src/shared/components/Sidebar.tsx`, `frontend/src/lib/worktrees.ts` (`worktreeDone`), `frontend/src/index.css`

**Interfaces:**
- Consume: `store/worktrees`, `useWorkOnTask` (tarea 5).
- Produce:
  - `<WorktreeList />`, `<NewWorktreeDialog onClose />` (nombre, rama de partida con `client.git.allBranches`, tarea opcional; con tarea, también con qué CLI abrir, y va por `useWorkOnTask`), `<RemoveWorktreeDialog worktree onClose />`, `<RenameWorktreeDialog />` y `<LinkWorktreeDialog />`.
  - `worktreeDone(task: Task | undefined, prState: PrState | undefined): boolean`: `task.status === 'completed'` o PR `merged`.

Reemplaza la sección "Terminals". Principal primero con la etiqueta `primary`. Cada grupo: nombre, `#42 Login con Google · task-42-login` (o la rama, o el sha corto si está desprendido), punto con la misma señal de agente trabajando, y debajo sus terminales. `＋` en el encabezado crea; `＋` por grupo abre un shell ahí. Click en el grupo: su primera terminal, o abre una si no tiene. El menú `Rename · Link to task · Remove` no aparece en el principal. Sin clon y con pestañas, las pestañas se listan sin grupo, como hoy.

Ligar reclama la tarea con `claim-task`. Eliminar pide `WorktreeChanges`; con cambios o pestañas abiertas muestra `3 uncommitted changes · 2 unpushed commits · 1 terminal will close`, cierra esas pestañas y fuerza solo tras confirmar.

- [ ] **Paso 1: tests que fallan**:
  - Lista: el principal va primero y sin menú; agrupa pestañas por `worktree`; click abre la primera terminal o una nueva; `＋` del grupo abre un shell con ese path; el punto aparece con un agente vivo.
  - `done task offers to remove and never removes on its own`, por tarea completada y por PR mergeado.
  - Eliminar (Foco 3): sin cambios ni pestañas va sin fuerza; con cambios muestra los números y fuerza tras confirmar; `Cancel` no hace nada; las pestañas del worktree se cierran.
  - Crear: sin tarea crea un suelto con la rama de partida; con tarea usa `start`. Renombrar no toca la rama. Ligar llama `link` y reclama.
- [ ] **Paso 2:** fallan; implementar con los componentes existentes.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Capturas con el `FakeClient` en oscuro y claro, a 1280×800 y 1024×700: sección con varios grupos, nombre largo y los tres diálogos. Revisar `index.css` sin selectores duplicados.
- [ ] **Paso 4:** commit `feat(worktrees): sección Worktrees del sidebar`.

### Tarea 7: Team worktrees en Overview y cierre

**Archivos:**
- Crear: `frontend/src/views/Overview.test.tsx`
- Modificar: `frontend/src/views/Overview.tsx`, `frontend/src/index.css`, `docs/superpowers/specs/2026-10-31-worktrees-design.md`, `AGENTS.md`, `docs/ROADMAP.md`

**Interfaces:**
- Consume: `teamWorktrees` (tarea 4), `<NewWorktreeDialog />` (tarea 6).

Sección `Team worktrees` arriba de My tasks: tarea (o nombre si es suelto), persona, rama, estado (`Agent working`, `Idle`, `Loose`) y marcador `Same task`. Botón `New worktree`. Las filas mías abren como en el sidebar y las de compañeros no son clickeables.

- [ ] **Paso 1: tests que fallan**: filas y marcador con dos personas en la misma tarea; una fila de compañero no es un botón; una mía selecciona su terminal; sin presencia de nadie muestra `No worktrees yet.`; `New worktree` abre el diálogo.
- [ ] **Paso 2:** implementar. Capturas en oscuro y claro, en los dos tamaños.
- [ ] **Paso 3:** spec: corregir los ajustes del plan listados arriba y quitar la restricción de rebasar sobre fase 13, que ya está en main. `AGENTS.md`: `device_worktrees` en los datos locales y la carpeta `<repo>.worktrees`. `docs/ROADMAP.md`: fila de worktrees ✅.
- [ ] **Paso 4:** suites completas: `cd server && go test ./...`, `cd desktop && go test -race ./...`, `cd frontend && npx tsc -b && npx vitest run`. Commit `feat(worktrees): Team worktrees en Overview y cierre`.
- [ ] **Paso 5:** prueba manual del usuario en la copia instalada: dos Work on this en dos tareas a la vez, cada agente en su carpeta sin pisarse; panel de Git al cambiar de pestaña; con otra cuenta, el aviso de "ya trabaja" y `Same task` en Overview; eliminar un worktree con cambios.

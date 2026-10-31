# Fase 13 — Notificaciones: plan de implementación

> **Para quien ejecuta:** SUB-SKILL REQUERIDA: superpowers:subagent-driven-development (recomendada) o superpowers:executing-plans, tarea por tarea. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** avisar, dentro de teamup y con una notificación de macOS, cuando un agente en una terminal te está esperando y cuando alguien te asigna una tarea en cualquiera de tus proyectos.

**Arquitectura:** Go detecta (silencio de la terminal en `termsvc`, asignaciones consultando `ops?since` de cada proyecto) y emite eventos Wails. El frontend decide si estás mirando ese lugar, muestra el aviso persistente y la marca, y pide la notificación de macOS a Go solo si la ventana no tiene foco. El clic en la notificación vuelve por un evento y el frontend navega.

**Tecnología:** Go 1.x + Wails v3 beta.17 (`pkg/services/notifications`), SQLite local (`localstore`), React/TS, vitest.

**Spec:** `docs/superpowers/specs/2026-10-30-fase-13-notificaciones-design.md`

## Restricciones globales

- Detección genérica: ninguna integración por CLI (ni hooks de Claude Code ni `notify` de Codex). Solo la salida del PTY, la campana `\a` / `OSC 9` / `OSC 777` y el proceso en primer plano.
- Silencio: **5 s** (`Options.Silence`). Trabajo mínimo después de tu entrada: **1 s** (`Options.MinWork`, ver tarea 2).
- Consulta de asignaciones: **cada 60 s**, todos los proyectos de `GET /v1/me`.
- Sin cambios en el servidor ni en `shared/api.md`. Las dos tablas locales nuevas van en `shared/entities.md` (como `push_cursor`).
- El servicio de notificaciones de Wails se registra solo si el ejecutable corre dentro de un `.app` (si no, Wails hace fallar el arranque). Bajo `go run`: sin notificaciones de macOS, `Notify` no hace nada.
- Textos (inglés, como el resto de la UI):
  - agente: título `"<CLI> is waiting"` (`"Agent is waiting"` si no se sabe), cuerpo `"<proyecto> · <nombre de la pestaña>"` (sin proyecto en Home: solo el nombre de la pestaña);
  - asignación: título `"<Persona> assigned you #<n>"` si el proyecto está abierto y se conoce `n`, si no `"<Persona> assigned you a task"`; cuerpo `"<título> · <proyecto>"`, o solo `"<proyecto>"` si no se conoce el título. **[Ajuste del plan]** Para proyectos no abiertos el título y `#n` solo se conocen si vienen en el op (`task.create`); no se baja el snapshot de otro proyecto para eso.
- Componentes visuales desde `shared/components` y estilos existentes (`.notification`, `.rail-review`). Sin componentes nuevos fuera de esa carpeta.
- Los avisos de trabajo de compañeros que existen (`store/notifications.ts`, 5 s) no cambian.

## Foco de revisión

1. **La pestaña ya no existe** (el agente salió o se cerró) cuando tocás su aviso o su notificación: el aviso se descarta, no abre nada ni tira error. Test en la tarea 3.
2. **Sin red, sesión vencida o proyecto del que te sacaron (403/404)** durante la consulta: no rompe, no avisa nada, reintenta en el próximo ciclo; un 403/404 borra el cursor de ese proyecto. Test en la tarea 4.
3. **Avalancha:** te asignan 20 tareas de golpe o un proyecto nuevo aparece en `/v1/me`: el proyecto nuevo arranca con cursor en `seq` sin avisar; con muchas asignaciones, se ven como máximo **3** avisos persistentes a la vez (los más nuevos) y todas quedan marcadas. Tests en tareas 4 y 5.
4. **Volvés a la pestaña sin tocar el aviso:** abrir la pestaña (o escribir en ella) borra su marca y su aviso. Abrir la tarea borra su marca y su aviso. Test en tareas 3 y 5.
5. **Reinicio de la app:** las marcas de tareas no vistas vuelven (están en SQLite) pero **no** se repiten avisos ni notificaciones de asignaciones ya avisadas. Test en la tarea 5.

---

### Tarea 1: Notificaciones de macOS (prueba primero)

**Archivos:**
- Crear: `desktop/internal/notify/notify.go`, `desktop/internal/notify/notify_test.go`
- Modificar: `desktop/cmd/teamup/main.go`, `desktop/internal/bridge/bridge.go` (campo + método), `scripts/local/install.sh`, `frontend/src/client/types.ts`, `frontend/src/client/bridgeClient.ts`, `frontend/src/test/fakeClient.ts`

**Interfaces:**
- Produce (Go):
  - `notify.Target struct { Kind string \`json:"kind"\`; WorkspaceID string \`json:"workspaceId,omitempty"\`; TerminalID string \`json:"terminalId,omitempty"\`; TaskID string \`json:"taskId,omitempty"\` }` con `Kind` `"terminal"` o `"task"`.
  - `notify.Sender interface { Send(title, body string, target Target) error }`.
  - `notify.InBundle(executable string) bool`: true si la ruta contiene `.app/Contents/MacOS/`.
  - `Bridge.Notifier notify.Sender` (campo; nil = no hace nada) y `func (b *Bridge) Notify(title, body, targetJSON string) error`.
  - Evento Wails `notification:open` con payload `notify.Target`.
- Produce (TS): en `Client`, `notifications: { notify(title: string, body: string, target: NotificationTarget): Promise<void>; onOpen(cb: (t: NotificationTarget) => void): () => void }` con `type NotificationTarget = { kind: 'terminal' | 'task'; workspaceId?: string; terminalId?: string; taskId?: string }`.

- [ ] **Paso 1: tests que fallan** en `notify_test.go`:
  - `TestInBundle`: `/Applications/teamup.app/Contents/MacOS/teamup` → true; `/tmp/go-build123/exe/teamup` → false.
  - `TestWailsSenderSendsTargetAsData`: un `wailsSender` sobre una interfaz chica `poster interface{ SendNotification(notifications.NotificationOptions) error }` falsa; `Send("t","b",Target{Kind:"terminal",TerminalID:"term-1"})` manda `Title "t"`, `Body "b"`, `ID` no vacío y distinto en dos llamadas, `Data["kind"]=="terminal"`, `Data["terminalId"]=="term-1"`.
  - `TestTargetFromResponse`: `UserInfo` `{"kind":"task","workspaceId":"w","taskId":"t"}` → `Target{Kind:"task",WorkspaceID:"w",TaskID:"t"}`; `UserInfo` vacío → `ok=false`.
- [ ] **Paso 2:** `cd desktop && go test ./internal/notify/` falla (paquete no existe).
- [ ] **Paso 3:** implementar `notify.go`: `InBundle`, `wailsSender{svc poster}` con `Send`, `TargetFromResponse(r notifications.NotificationResponse) (Target, bool)`, y `New() (*notifications.NotificationService, Sender)`. Sonido: el default (`Sound: nil`).
- [ ] **Paso 4:** en `main.go`, solo si `notify.InBundle(os.Executable())`: crear el servicio, agregarlo a `Services`, asignar `br.Notifier`, pedir `RequestNotificationAuthorization()` en una goroutine después de `app.Run` arrancar (en `OnStartup` del servicio o con `app.Event.OnApplicationEvent(events.Common.ApplicationStarted, …)`), y `OnNotificationResponse`: con `TargetFromResponse` ok, `application.InvokeSync(func(){ win.Show(); win.UnMinimise(); win.Focus() })` y `app.Event.Emit("notification:open", target)`. Además: si la variable `TEAMUP_NOTIFY_TEST=1` está puesta, mandar al arrancar una notificación `"teamup"` / `"Notifications work"` con target `{kind:"terminal"}` (diagnóstico, se documenta en `AGENTS.md` en la tarea 6).
- [ ] **Paso 5:** `Bridge.Notify`: decodifica `targetJSON` (error `bad_request` si no es JSON), `nil` Notifier → `nil`. Test en `desktop/internal/bridge` con un `Sender` falso: llama una vez con lo recibido.
- [ ] **Paso 6:** frontend: `notifications` en `types.ts`, `bridgeClient.ts` (`Notify` + `Events.On('notification:open')`, un solo listener como `listenTerminal`) y `FakeClient` (`notify: vi.fn()`, `emitOpen(t)` para tests). Test en `bridgeClient.test.ts`: `notification:open` llega al callback con el target.
- [ ] **Paso 7:** `install.sh`: generar `teamup.icns` desde `frontend/public/favicon.svg` (`qlmanage -t -s 1024` → `sips` a los tamaños de un iconset → `iconutil -c icns`), copiarlo a `Contents/Resources/`, agregar `CFBundleIconFile` al Info.plist y, después de mover el bundle, `codesign --force --deep --sign - "$app"`.
- [ ] **Paso 8:** `cd desktop && go test ./...` y `cd frontend && npx vitest run` en verde.
- [ ] **Paso 9: commit** `feat(fase 13): notificaciones de macOS en la app instalada`.
- [ ] **Paso 10: PUERTA.** Pedirle al usuario: cerrar la app, `! /Applications/teamup/scripts/local/install.sh`, luego `! open -a teamup --env TEAMUP_NOTIFY_TEST=1`, aceptar el permiso, ver el banner y tocarlo (la app pasa al frente). Si el permiso no aparece o no hay banner: **parar** y decidir con el usuario antes de la tarea 2.

### Tarea 2: Detectar que el agente te espera (`termsvc`)

**Archivos:**
- Crear: `desktop/internal/termsvc/waiting.go`, `desktop/internal/termsvc/waiting_test.go`
- Modificar: `desktop/internal/termsvc/termsvc.go`, `desktop/internal/termsvc/pty_unix.go` (argv del primer plano), `desktop/internal/termsvc/pty_windows.go` (stub), `desktop/internal/bridge/bridge.go` y `terminal.go`, `desktop/internal/termsvc/termsvc_test.go`

**Interfaces:**
- Produce:
  - `termsvc.Options` gana `Silence time.Duration` (default 5 s), `MinWork time.Duration` (default 1 s) y `Agents map[string]string` (nombre de binario → nombre visible, p. ej. `"claude": "Claude Code"`).
  - `termsvc.OpenOptions` gana `Armed bool`: la pestaña arranca esperando una respuesta (abierta con un prompt de tarea).
  - Evento `terminal:waiting` con `termsvc.Waiting{ID string \`json:"id"\`; CLI string \`json:"cli"\`}` (`CLI` = nombre visible).
  - Bridge: `New` pasa `Agents` construido desde `agentcli.Catalog`; `TerminalOpen` pone `Armed: ctxFile != ""` cuando la CLI está instalada.

La máquina de estados (`waiting.go`, pura, con tiempos inyectados):

```go
type turn struct {
    armed     bool      // hubo entrada tuya desde el último aviso
    lastInput time.Time
    lastOut   time.Time
}
func (t *turn) input(b []byte, now time.Time)        // ignora reportes de la terminal; si no, arma y guarda lastInput
func (t *turn) output(b []byte, now time.Time) bool  // guarda lastOut; true si trae BEL/OSC 9/OSC 777 y está armado
func (t *turn) silent(now time.Time, silence, minWork time.Duration) bool
// silent: armado && lastOut.Sub(lastInput) >= minWork && now.Sub(lastOut) >= silence
// Cuando silent u output devuelven true y el primer plano es un agente, se emite y armed=false.
```

Reportes de la terminal que `input` ignora: `ESC [ I`, `ESC [ O`, `ESC [ M…` (mouse X10), `ESC [ < …` (mouse SGR), y respuestas `ESC [ … R` / `ESC [ ? … c` / `ESC ] …` (consultas de posición/atributos/colores). Una campana sola dentro de un `OSC` (terminador `BEL` de `OSC 0/2`, el título) **no** cuenta como aviso: solo `\a` fuera de un OSC, o un OSC cuyo número es `9` o `777`.

- [ ] **Paso 1: tests puros que fallan** (`waiting_test.go`, tiempos fijos):
  - `TestSilenceAfterWorkFires`: input `"hola\r"` en t0, output en t0+100ms … t0+2s, `silent(t0+7s)` → true.
  - `TestTypingWithoutSendingDoesNotFire`: inputs `"h"`, `"o"`, `"l"` con su eco dentro de 50 ms, `silent(+10s)` → false (eco < MinWork).
  - `TestSingleKeyAnswerRearms`: tras un aviso (armed=false), input `"1"`, output por 3 s, `silent(+5s después)` → true.
  - `TestOneNoticePerTurn`: después de un true, sin input, más output y silencio → false.
  - `TestTerminalReportsDoNotArm`: tras un aviso, input `"\x1b[I"`, `"\x1b[O"`, `"\x1b[<0;10;5M"`, `"\x1b[12;40R"` y output → `silent` false.
  - `TestBellFiresWhenArmed`: armado, output `"listo\a"` → true; no armado → false; output `"\x1b]0;título\a"` → false; `"\x1b]9;done\a"` → true; `"\x1b]777;notify;a;b\a"` → true.
- [ ] **Paso 2:** `go test ./internal/termsvc/ -run 'Silence|Typing|SingleKey|OneNotice|Reports|Bell'` falla.
- [ ] **Paso 3:** implementar `turn` en `waiting.go`.
- [ ] **Paso 4:** test de integración que falla en `termsvc_test.go`, con PTY real y `Options{Silence: 300ms, MinWork: 100ms, Agents: {"fakeagent": "Fake Agent"}}`: un script `fakeagent` en un `t.TempDir()` (en `PATH` del shell de la prueba) que imprime una línea cada 50 ms durante 400 ms y luego hace `read`:
  - `TestWaitingIsEmittedForAnAgent`: `Write(id, "fakeagent\r")` → llega `terminal:waiting {id, "Fake Agent"}` una vez antes de 2 s.
  - `TestNoWaitingForAPlainProgram`: mismo script con otro nombre (`slowprint`) → no llega `terminal:waiting` en 1.5 s.
  - `TestArmedTabWaitsWithoutInput`: `Open` con `Input: "fakeagent\r"` y `Armed: true` → llega el evento sin ningún `Write`.
- [ ] **Paso 5:** cablear en `termsvc.go`: cada `session` tiene un `turn` con mutex; `Write` llama `input`; `pump` llama `output` en cada lectura y tiene un tercer timer de silencio (re-armado en cada lectura). Al dispararse, consultar el primer plano: `proc.foregroundArgs() []string` (en `pty_unix.go`: pgrp con `foreground()`, luego `ps -o args= -g <pgrp>` o equivalente; compara el `filepath.Base` de cada palabra de argv contra `Agents`, así `node /…/bin/codex` también cuenta). Si no es agente, no emite y no desarma. `pty_windows.go`: `foregroundArgs` devuelve nil.
- [ ] **Paso 6:** bridge: `Agents` desde `agentcli.Catalog` (`Binary` → `Name`) en `New`; `Armed` en `TerminalOpen` como dice Interfaces. Test en `bridge` (existe `terminal_test.go`?: si no, el que cubra `TerminalOpen`): con prompt de tarea e instalada, `OpenOptions.Armed` es true; sin prompt, false.
- [ ] **Paso 7:** `cd desktop && go test ./...` en verde (incluida la suite de `termsvc` con `-race`: `go test -race ./internal/termsvc/`).
- [ ] **Paso 8: commit** `feat(fase 13): termsvc avisa cuando un agente queda esperando`.

### Tarea 3: Avisos del agente en teamup y en macOS

**Archivos:**
- Crear: `frontend/src/store/alerts.ts`, `frontend/src/store/alerts.test.ts`, `frontend/src/shared/components/Alerts.tsx`, `frontend/src/shared/components/Alerts.test.tsx`
- Modificar: `frontend/src/client/types.ts`, `client/bridgeClient.ts`, `client/terminalEvents.ts` (si el router es el lugar), `test/fakeClient.ts`, `store/terminal.ts`, `shared/components/TerminalTabs.tsx`, `views/Desk.tsx`, `App.tsx` y `views/Home.tsx` (montar `<Alerts />`), `index.css`

**Interfaces:**
- Consume: `terminal:waiting` (tarea 2), `client.notifications` (tarea 1).
- Produce:
  - `TerminalPort.onWaiting(cb: (w: { id: string; cli: string }) => void): () => void`; `FakeClient.terminal.emitWaiting(id, cli)`.
  - `TerminalState` gana `waiting: string[]` (ids con marca) y `deskVisible: boolean`; `terminal.setDeskVisible(v: boolean)`; `terminal.select(id)` y `terminal.write`-desde-la-UI (donde hoy se llama `client.terminal.write` en `TerminalView`) borran la marca de ese id; `exited`/`closeTab` también.
  - `store/alerts.ts`, store externo con el mismo patrón que `store/terminal.ts`:
    - `type Alert = { key: string; title: string; body: string; target: NotificationTarget }`
    - `alerts.raise(a: Alert)`: agrega (sin duplicar `key`), deja los **3** más nuevos visibles; si `!document.hasFocus()` llama `client.notifications.notify(a.title, a.body, a.target)`.
    - `alerts.dismiss(key)`, `alerts.dismissWhere(pred: (a: Alert) => boolean)`, `useAlerts()`.
    - `windowFocused()`: `document.hasFocus()` (un solo lugar, para mockear en tests).
  - `<Alerts />`: los avisos persistentes abajo a la derecha, con las clases `.notification` / `.notification-main` existentes y un botón cerrar (`Button` de `shared/components`, `aria-label="Dismiss"`). Click → `openTarget(target)`.
  - `openTarget(t: NotificationTarget)` (en `alerts.ts`): `terminal` → si la pestaña existe, `terminal.select(id)` (que revela Desk); si no, nada. `task` → tarea 5 lo completa.

Regla "estás mirando": al llegar `waiting` para `id`: si `windowFocused() && deskVisible && activeId === id` → nada (ni marca ni aviso). Si no → marca en la pestaña y `alerts.raise({ key: 'term:'+id, title: \`${cli || 'Agent'} is waiting\`, body, target: {kind:'terminal', terminalId:id} })`, con `body` = `"<proyecto> · <tab.name>"` o `tab.name` en Home. `client.notifications.onOpen` → `openTarget`.

- [ ] **Paso 1: tests que fallan** (`alerts.test.ts`, con `FakeClient` y `windowFocused` mockeado):
  - `waiting on a hidden tab marks it and raises one alert`: dos pestañas, activa la 1, `emitWaiting('term-2','Claude Code')` → `waiting` contiene `term-2`, un aviso `"Claude Code is waiting"`, `notify` llamado una vez (ventana sin foco).
  - `no alert while you look at that tab`: foco, Desk visible, activa `term-1`, `emitWaiting('term-1', …)` → sin marca, sin aviso, sin `notify`.
  - `focused but elsewhere: alert without macOS`: foco, activa otra → aviso sí, `notify` no.
  - `selecting the tab clears its mark and alert` (Foco de revisión 4), y lo mismo al escribir en ella.
  - `opening an alert for a closed tab just dismisses it` (Foco de revisión 1).
  - `notification click selects the tab`: `emitOpen({kind:'terminal', terminalId:'term-2'})` → `activeId === 'term-2'`.
  - `keeps the newest three alerts`.
- [ ] **Paso 2:** `npx vitest run src/store/alerts.test.ts` falla.
- [ ] **Paso 3:** implementar el port, el store, la regla y `openTarget`.
- [ ] **Paso 4:** `Alerts.test.tsx` que falla: renderiza el aviso con título y cuerpo, `Dismiss` lo saca, click en el cuerpo llama `openTarget`. Implementar `Alerts.tsx`, montarlo en `App.tsx` y `Home.tsx` junto a `<Notifications />`.
- [ ] **Paso 5:** marca en la pestaña: en `TerminalTabs.tsx`, un punto (`<i className="tab-waiting" aria-hidden />`) y el `aria-label` de la pestaña termina en `", waiting"`. Test en el test existente de Desk/TerminalTabs: con `waiting: ['term-2']` la pestaña 2 se anuncia `"… , waiting"`. CSS del punto copiando tamaño y color de `.rail-review`.
- [ ] **Paso 6:** `Desk.tsx` llama `terminal.setDeskVisible(visible)` en un efecto (y `false` al desmontar).
- [ ] **Paso 7:** `npx tsc -b && npx vitest run` en verde. Captura en la vista previa (tema oscuro y claro) del aviso y del punto en la pestaña.
- [ ] **Paso 8: commit** `feat(fase 13): avisos cuando un agente te espera`.

### Tarea 4: Asignaciones de todos tus proyectos (Go)

**Archivos:**
- Crear: `desktop/internal/assignwatch/watch.go`, `desktop/internal/assignwatch/watch_test.go`, `desktop/internal/bridge/assignments.go`, `desktop/internal/bridge/assignments_test.go`
- Modificar: `desktop/internal/localstore/store.go`, `sqlite.go`, `sqlite_test.go`, `shared/entities.md`, `desktop/internal/bridge/bridge.go` (arranque/parada)

**Interfaces:**
- Produce (localstore, migración nueva al final de `migrations`):
  - tabla `assignment_cursor (workspace_id text primary key, seq integer not null)`;
  - tabla `unseen_assignments (workspace_id text not null, task_id text not null, task_title text not null, actor_id text not null, actor_name text not null, op_seq integer not null, at text not null, primary key (workspace_id, task_id))`;
  - `AssignmentCursor(ctx, workspaceID) (int64, bool, error)`, `SetAssignmentCursor(ctx, workspaceID string, seq int64) error`, `DeleteAssignmentCursor(ctx, workspaceID) error`;
  - `AddUnseenAssignment(ctx, a Assignment) error` (upsert), `UnseenAssignments(ctx) ([]Assignment, error)`, `SeeAssignment(ctx, workspaceID, taskID string) error`;
  - `localstore.Assignment{WorkspaceID, TaskID, TaskTitle, ActorID, ActorName string; OpSeq int64; At time.Time}`.
- Produce (`assignwatch`):
  - `Watcher{API API; Store Store; Emit func(localstore.Assignment); Me func(ctx) (userID string, workspaces []Workspace, err error); Interval time.Duration}` con `Workspace{ID, Name string}`, `API` = la interfaz chica de `auth.Client.Do` que ya usa `syncsvc`.
  - `func (w *Watcher) Check(ctx context.Context)`: una pasada por todos los proyectos.
  - `func (w *Watcher) Run(ctx context.Context)`: `Check` y luego cada `Interval` (60 s) hasta `ctx.Done()`; un canal `Poke()` dispara un `Check` inmediato.
- Produce (bridge):
  - `func (b *Bridge) UnseenAssignments() ([]AssignmentDTO, error)`, `func (b *Bridge) SeeAssignment(workspaceID, taskID string) error`, `func (b *Bridge) CheckAssignments()` (hace `Poke`).
  - `AssignmentDTO` JSON: `{workspaceId, workspaceName, taskId, taskTitle, actorId, actorName, opSeq, at}`.
  - Evento `assignment:new` con un `AssignmentDTO`.
  - El watcher arranca cuando hay sesión (en `remember`) y para en `stopWorkspaces`/`SignOut`.

Reglas de `Check` por proyecto:
- Sin cursor → `GET /v1/workspaces/{id}/ops?since=0&limit=1`, guardar `seq` (el head) como cursor, **no avisar**.
- Con cursor → páginas de `ops?since=<cursor>&limit=500` mientras `hasMore`; por cada op: `task.assign` con `payload.actorId == userID`, o `task.create` con `userID` en `payload.assigneeIds` (título = `payload.title`), y en los dos `op.actorId != userID` → `AddUnseenAssignment` y `Emit`. Guardar cursor al final de cada página.
- `actorName`: de `GET /v1/workspaces/{id}/members` (una vez por `Check` y proyecto, solo si hubo asignaciones); si falla, `""`.
- Error de red / 401: cortar esa pasada sin tocar cursores. 403/404: `DeleteAssignmentCursor` y seguir.
- Proyectos que ya no están en `/v1/me`: se ignoran (los cursores viejos no molestan).

- [ ] **Paso 1: tests de localstore que fallan** (`sqlite_test.go`): cursor ausente → `ok=false`; set/get; delete; add dos veces la misma tarea → una fila con los datos nuevos; `SeeAssignment` la borra; `UnseenAssignments` ordenado por `op_seq`.
- [ ] **Paso 2:** fallan; implementar migración y métodos; pasan. Documentar las dos tablas en `shared/entities.md` junto a `push_cursor`.
- [ ] **Paso 3: tests de `assignwatch` que fallan** con una `API` falsa que sirve ops por proyecto:
  - `TestFirstCheckOnlySetsTheCursor` (Foco 3): head 40 con asignaciones viejas → ningún `Emit`, cursor 40.
  - `TestAssignToMeIsReported`: `task.assign` a mí por `user-2` → un `Emit` con `ActorName` de members y fila en unseen.
  - `TestCreateWithMeAsAssignee`: `task.create` con `assigneeIds: [me]` y `title: "Login"` → `TaskTitle "Login"`.
  - `TestMyOwnAssignmentsAreIgnored`: `actorId == me` → nada.
  - `TestPagesUntilNoMore`: `hasMore` en la primera página → pide la segunda desde el seq de la última op.
  - `TestNetworkErrorKeepsCursors` y `TestForbiddenDropsTheCursor` (Foco 2).
  - `TestPokeChecksNow`: `Run` con `Interval` de 1 h; `Poke` → una pasada inmediata.
- [ ] **Paso 4:** fallan; implementar `watch.go`; pasan.
- [ ] **Paso 5:** bridge: test que falla en `assignments_test.go` (con el `fakeserver` existente si sirve, si no con los fakes del paquete): `UnseenAssignments` devuelve lo guardado con `workspaceName` de `Me`; `SeeAssignment` lo borra; un `Emit` del watcher sale como `assignment:new`. Implementar y cablear arranque/parada.
- [ ] **Paso 6:** `cd desktop && go test -race ./...` en verde.
- [ ] **Paso 7: commit** `feat(fase 13): el desktop detecta tareas que te asignan en cualquier proyecto`.

### Tarea 5: Avisos y marcas de asignación

**Archivos:**
- Crear: `frontend/src/store/assignments.ts`, `frontend/src/store/assignments.test.ts`
- Modificar: `client/types.ts`, `client/bridgeClient.ts`, `test/fakeClient.ts`, `store/alerts.ts` (`openTarget` para `task`), `store/session.tsx` (`openProject(id, taskId?)`), `store/workspace.tsx` (abrir la tarea pedida al cargar; disparar `check()` al recibir un op `task.assign`/`task.create` hacia vos), `shared/components/Rail.tsx`, `shared/components/TaskCard.tsx`, `shared/components/Start.tsx`, `shared/components/ProjectSwitcher.tsx`, `views/TaskDetail.tsx`, `index.css`

**Interfaces:**
- Consume: bridge de la tarea 4, `alerts` de la tarea 3.
- Produce:
  - `Client.assignments: { unseen(): Promise<Assignment[]>; see(workspaceId: string, taskId: string): Promise<void>; check(): void; onNew(cb: (a: Assignment) => void): () => void }` con `type Assignment = { workspaceId: string; workspaceName: string; taskId: string; taskTitle: string; actorId: string; actorName: string; opSeq: number; at: string }`; `FakeClient.assignments.emitNew(a)`.
  - `store/assignments.ts` (store externo): `unseen: Assignment[]`; `assignments.load()` al arrancar la sesión (solo marcas, **sin** avisos — Foco 5); `onNew` agrega y avisa; `assignments.see(ws, task)` borra local y llama `client.assignments.see`; selectores `unseenInWorkspace(ws): Set<string>` y `workspacesWithUnseen(): Set<string>`.
  - `openTarget({kind:'task', workspaceId, taskId})`: si es el proyecto abierto → `openTask(taskId)`; si no → `openProject(workspaceId, taskId)`.

Regla al llegar una asignación: si `windowFocused()` y el proyecto abierto es ese y la tarea abierta es esa → `see` directo, sin aviso. Si no → `alerts.raise({ key: 'task:'+ws+':'+task, … })` con los textos de Restricciones globales (`#n` y título desde el workspace abierto si coincide).

- [ ] **Paso 1: tests que fallan** (`assignments.test.ts`):
  - `new assignment raises an alert and marks the task` con textos exactos: proyecto abierto, tarea #42 "Login" de "Ana" → `"Ana assigned you #42"` / `"Login · Oikos"`.
  - `other project uses the op title or just the project`: título vacío → `"Ana assigned you a task"` / `"Oikos"`.
  - `looking at the task: no alert, marked seen`.
  - `startup loads marks without alerts` (Foco 5).
  - `twenty at once: three alerts, twenty marks` (Foco 3).
  - `click opens the other project and then the task`: `openTarget` con otro ws → `openProject(ws, task)` y al cargar ese ws, `openTask(task)`.
  - `opening the task clears its mark and alert` (Foco 4).
- [ ] **Paso 2:** fallan; implementar port, store, `openProject(id, taskId?)` y la apertura pendiente en `workspace.tsx`; pasan.
- [ ] **Paso 3:** marcas con test cada una: punto en `TaskCard` (`aria-label` de la tarjeta suma `", new for you"`), en el ícono Tasks del riel (mismo patrón que `rail-review`, `aria-label "Tasks, assigned to you"`), en la fila del proyecto en Recent de `Start.tsx` y en `ProjectSwitcher` (`", new tasks for you"`). `TaskDetail` llama `assignments.see` al abrir la tarea.
- [ ] **Paso 4:** en `workspace.tsx`, un op en vivo `task.assign`/`task.create` hacia vos de otra persona llama `client.assignments.check()` (para no esperar los 60 s).
- [ ] **Paso 5:** `npx tsc -b && npx vitest run` en verde; capturas en la vista previa (oscuro y claro) de aviso, tarjeta, riel y Recent.
- [ ] **Paso 6: commit** `feat(fase 13): avisos y marcas cuando te asignan una tarea`.

### Tarea 6: Cierre

**Archivos:** `AGENTS.md`, `docs/ROADMAP.md`, `docs/PENDIENTES.md`

- [ ] **Paso 1:** `AGENTS.md`, sección de la copia instalada: notificaciones de macOS solo ahí (firma ad hoc), `open -a teamup --env TEAMUP_NOTIFY_TEST=1` para probarlas, y en Desktop las dos tablas nuevas del SQLite.
- [ ] **Paso 2:** `docs/ROADMAP.md`: fila 13 ✅ con el alcance reducido y enlace al spec; `docs/PENDIENTES.md`: menciones, pedidos de review, bandeja y `@todos` como pendientes de la fase 13.
- [ ] **Paso 3:** suites completas: `cd server && go test ./...`, `cd desktop && go test -race ./...`, `cd frontend && npx tsc -b && npx vitest run`. Todo en verde.
- [ ] **Paso 4: commit** `docs(fase 13): cierre`.
- [ ] **Paso 5:** prueba manual del usuario en la copia instalada: dejar claude trabajando en una pestaña, ir a otra / a otra app, recibir el aviso y la notificación; que otra cuenta (o el mismo usuario desde el desktop de desarrollo con otra cuenta) le asigne una tarea en otro proyecto.

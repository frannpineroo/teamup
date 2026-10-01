# Presencia de trabajo y push en Activity (fase 6c)

Spec de feature para que el equipo vea quién está trabajando en qué tarea y con qué CLI de
agente, y para que los push hechos desde la clone de cada persona aparezcan en Activity y el
Overview. [`shared/api.md`](../../../shared/api.md) y
[`shared/entities.md`](../../../shared/entities.md) siguen siendo normativos; este documento
fija qué hace la feature, qué cambia en esas specs y cómo sabemos que está terminada.

## Contexto

- **La presencia ya viaja.** El frontend publica presencia cada vez que cambia lo que la
  persona mira (`workspace.tsx`): `state: 'active'`, un `activity` como "Looking at a task",
  `currentTaskId` y `filePath`. `Presence` ya tiene los campos `state`, `activity` y
  `currentTaskId`, y `PresenceState` ya incluye `working`, que nadie usa todavía. Team y el
  Overview ya leen la presencia.
- **Hay terminal con CLIs de agentes (6a).** Cada pestaña sabe qué CLI abrió (`cli`), pero
  ninguna está ligada a una tarea. teamup no ve qué hace el agente ni con qué modelo: las
  CLIs no lo exponen.
- **Hay acciones de git (6b).** Push y Publish desde Project con el `git` del sistema. Pero
  muchos push los hace la CLI del agente dentro de la terminal, o una terminal externa.
- **Los eventos se derivan de ops.** El server narra cada op en `server/internal/ops/events.go`
  y el frontend replica la misma narración en `deriveEvent`
  (`frontend/src/domain/apply.ts`), con el mismo id (`ev_<opId>`). Los clientes nunca
  escriben eventos directamente.
- **Fase 11.** El roadmap tiene "Trabajar en esto" completo en la fase 11: crear la rama,
  abrir la CLI pasándole descripción, checklist e hilo, y marcar la presencia. La 6c pone el
  botón en su forma mínima; la 11 le suma la rama y el contexto sobre el mismo botón.

## Objetivo

Al terminar:

- Desde el detalle de una tarea, una persona elige una CLI con **Work on this** y se abre una
  pestaña de terminal en la carpeta del repo, ligada a esa tarea.
- Mientras esa pestaña siga viva, sus compañeros ven "Working on #12 with Claude Code" en
  Team, en el Overview y en el detalle de la tarea #12. Cuando la pestaña termina (se sale
  del shell) o se cierra, vuelve a la presencia normal; si la app se cierra, la presencia
  expira sola. Salir de la CLI deja el shell de la pestaña vivo: la pestaña sigue contando.
- Cada push hecho desde la clone vinculada, venga del botón Push, de la terminal embebida o
  de una terminal externa, aparece una vez en Activity y el Overview ("pushed 3 commits to
  main"). Si la rama pertenece a una tarea, aparece también en la actividad de esa tarea.

## Alcance

Adentro:

- `taskId` opcional al abrir una pestaña de terminal (desktop, bridge, `TerminalPort`).
- Botón **Work on this** en el detalle de la tarea.
- Presencia `working` derivada de las pestañas vivas ligadas a una tarea.
- Fila "working on this" en el detalle de la tarea; `working` visible en Team y el Overview.
- Detección de push por el reflog de la clone, cursor local en SQLite y op `git.push`.
- Validación y narración de `git.push` en el server y en el frontend.
- Los cambios de `shared/api.md` y `shared/entities.md` que describe este documento.

Afuera:

- Crear o cambiar de rama desde **Work on this**, y pasarle a la CLI la descripción, el
  checklist o el hilo de la tarea: fase 11.
- Indicador de quién trabaja en cada tarjeta del board o de la lista de tareas: rediseño de
  vistas.
- Modelo, progreso o estado interno del agente: las CLIs no lo exponen.
- Webhooks de GitHub o cualquier detección de push del lado del server.
- Push de otras clones o de otras personas que no usan teamup.
- Narrar `push --delete`, tags o remotos que no sean `origin`.
- Polling por tiempo del reflog.

## Reglas generales

- La presencia sigue siendo efímera: nada de presencia va al oplog ni a Postgres.
- Un push se cuenta una sola vez: el id del op sale de datos del push, no del momento en que
  se lee, y el server descarta ops repetidos por id.
- La primera lectura de una clone nunca emite: toma el estado del reflog como punto de
  partida.
- Fallar al leer el reflog no molesta a la persona: se loguea y no se emite nada.
- Textos de la UI en inglés, como en el resto de la app.

## Presencia "trabajando"

### Desktop (`termsvc` y bridge)

- `termsvc.Info` y `termsvc.OpenOptions` suman `TaskID string` (`json:"taskId,omitempty"`).
  `List()` lo devuelve, así una recarga del frontend recupera qué pestaña es de qué tarea.
- `Bridge.TerminalOpen(cli, cols, rows)` pasa a
  `TerminalOpen(cli, taskID string, taskSeq, cols, rows int)`. `taskID` vacío abre una
  pestaña común, como hoy. Con `taskID`, el título de la pestaña es
  `#<taskSeq> · <nombre de la CLI>` (el nombre sale del catálogo de `agentcli`), o solo
  `#<taskSeq>` si es Shell. La carpeta sigue siendo la del repo.
- El comportamiento con una CLI no instalada no cambia: comando de instalación precargado,
  sin ejecutar.

### Frontend

- `TerminalPort.open(cli, cols, rows, task?: { id: string; seq: number })` y
  `TerminalInfo.taskId?: string`. `terminal.openTab(cli, cols, rows, task?)` en el store de
  terminal.
- **Work on this** en `TaskDetail`: abre el mismo menú de CLIs detectadas que el panel de la
  6a (incluye Shell). Si ya hay una pestaña viva (`exited === null`) con ese `taskId`, el
  botón la enfoca y abre el panel en vez de mostrar el menú. Sin soporte de terminal
  (`supported()` falso), el botón no se muestra.
- **Qué se publica.** El efecto que publica presencia en `workspace.tsx` suma como entrada
  la pestaña de tarea viva más reciente, leída del store de terminal con un selector que
  devuelve solo `{ taskId, cli }` de esa pestaña (o `null`), para que el tráfico de la
  terminal no re-renderice el workspace.
  - Con pestaña de tarea viva: `state: 'working'`, `currentTaskId: <taskId>`,
    `activity: "Working on " + título de la pestaña con " · " cambiado por " with "`
    ("Working on #12 with Claude Code"; con Shell, "Working on #12"), y `filePath` como hoy.
  - Sin pestaña de tarea viva: lo de hoy (`state: 'active'`, `activityLabel(focus)`,
    `currentTaskId` y `filePath` del foco).
  - "Más reciente" es el orden de apertura en el store: la última abierta que siga viva.
  - Si la tarea de la pestaña ya no existe en el snapshot, esa pestaña no cuenta y se cae a
    la siguiente o a la presencia normal.
- **Vistas.**
  - Team: la lista y el detalle del miembro ya muestran `activity` y la tarea actual; el
    punto de estado muestra `working` con su color propio.
  - Overview: el bloque de presencia muestra `working` y su `activity`.
  - `TaskDetail`: fila nueva con un renglón por persona cuya presencia tiene
    `state: 'working'` y `currentTaskId` igual a la tarea: avatar y "<Nombre> is working on
    this with <CLI>" (sin " with <CLI>" si el `activity` no la nombra). La CLI sale de lo que
    sigue a " with " en el `activity`; la persona actual también aparece. Sin nadie
    trabajando, la fila no se muestra.

## Detección de push

### Lectura (`gitsvc/pushes.go`)

`Service.Pushes(ctx, since map[string]Cursor) ([]Push, map[string]Cursor, error)`, con el
`git` del sistema (`s.run`). `Cursor { SHA string; At time.Time }` es la entrada más nueva ya
vista del reflog de una ref, sea o no un push:

- Lista las refs `refs/remotes/origin/*` sin `origin/HEAD`.
- Por cada ref lee su archivo de reflog (`<git rev-parse --git-common-dir>/logs/<ref>`, un solo
  proceso para todas las refs; cada
  línea es `<sha viejo> <sha nuevo> <quién> <unix> <tz>\t<mensaje>`). Las entradas nuevas son las que están por encima de la entrada del cursor (mismo
  sha y misma fecha). Si esa entrada ya no está (reflog podado), son las de fecha posterior
  a `since[ref].At`. Git anota varios push en el mismo segundo con la misma fecha: por eso
  el cursor es una entrada y no solo una fecha.
- De las entradas nuevas se queda con las de mensaje `update by push`.
- Para cada push, con el sha viejo de su línea:
  - sha viejo en ceros: `newBranch: true`, `commits: 0`;
  - si `git merge-base --is-ancestor <viejo> <nuevo>` falla: `forced: true`, `commits: 0`;
  - si no: `commits` = `git rev-list --count <viejo>..<nuevo>`.
- Devuelve también el nuevo cursor por ref: la entrada más nueva de cada reflog, haya
  emitido o no.
- Una ref cuyo reflog no existe (por ejemplo `core.logAllRefUpdates` desactivado, o una
  clone recién hecha) recibe un cursor vacío y no es error. Sin ningún cursor es el punto de
  partida; si hay cursores, una ref sin cursor apareció después y todos sus push cuentan.
- `Push { Branch, HeadSHA string; Commits int; Forced, NewBranch bool; At time.Time }`.
  `Branch` es el nombre sin `origin/`.

### Cursor local

- Tabla nueva en el SQLite local (migración nueva de `localstore`):
  `push_cursor (workspace_id text not null, ref text not null, last_sha text not null, last_at text not null, primary key (workspace_id, ref))`.
- Sin filas para el workspace: la lectura guarda los cursores devueltos y no emite nada.
  Siempre guarda además una fila con `ref` vacía que marca el punto de partida como tomado:
  así una clone sin refs de `origin` todavía (un repo nuevo) reporta su primer publish.
- Al vincular otra carpeta al workspace se borran sus filas: la nueva clone toma su propio
  punto de partida.
- El cursor avanza recién después de encolar los ops del push.

### Envío

- Cada `Push` se vuelve un op `git.push` encolado con `Workspace.Mutate`, el mismo outbox
  que ya reintenta cuando no hay conexión.
- `id`: `push_` + los primeros 32 caracteres hex de
  `sha256(workspaceId + "\x00" + ref + "\x00" + headSha + "\x00" + fecha unix)`. Incluye la
  fecha para que volver a pushear un sha ya pusheado (por ejemplo, un force push de vuelta)
  cuente como push nuevo.
- `entityType: "branch"`, `entityId`: la rama. `actorId`/`actorKind`: la persona logueada.
  `at`: la hora local; el server la reemplaza por la suya, como en todo op.
- `payload`: `branch`, `headSha`, `commits`, `forced`, `newBranch`.

### Cuándo se lee

En el bridge, de a una por vez (un mutex: una lectura espera a la que está corriendo, así
ningún push queda para la próxima):

- dentro de `GitStatus` (el frontend lo llama al volver el foco, en cualquier vista);
- dentro de `GitSync` (lo llama Project al abrirse y después de cada acción de git);
- después de un `GitPush` exitoso;
- cuando termina una pestaña de terminal.

Solo con la carpeta vinculada y una sesión activa.

## Server

- `domain.OpGitPush = "git.push"`.
- Validación: el actor es un usuario (`actorKind: user`) miembro del workspace; `entityType`
  es `branch`; `branch` no vacío e igual a `entityId`; `headSha` de 40 caracteres hex;
  `commits >= 0`. Si no, `invalid`.
- Apply: nada que guardar fuera del oplog; el op queda en el oplog y deriva un evento.
- Visibilidad: lo ven todos los miembros del workspace, como los ops de tareas.
- Para el evento, `store.Tx` suma `TaskIDsByBranch(ctx, branch) ([]string, error)` (tareas
  del workspace de la transacción) en memstore y pgstore, con casos en `storetest`.

## Evento

Igual en `server/internal/ops/events.go` y en `deriveEvent` del frontend:

- `verb: "git.pushed"`.
- `text`:
  - `newBranch`: `published branch <rama>`;
  - `forced`: `force-pushed to <rama>`;
  - si no: `pushed <n> commit(s) to <rama>` (`1 commit`, `3 commits`).
- `taskId`: si exactamente una tarea del workspace tiene `branch` igual a la rama, su id; con
  cero o más de una, `null`.
- `filePath: null`. `payload`: `branch`, `headSha`, `commits`.

En el frontend, `Op<'git.push'>` se suma a los tipos; `apply` no cambia entidades y solo
agrega el evento. Activity y el Overview pintan el evento por su `text`, como cualquier otro
evento: no hace falta nada nuevo en esas vistas. La actividad del detalle de tarea lo
muestra cuando tiene `taskId`.

## Casos borde

- Dos pestañas de tareas distintas vivas: manda la última abierta; al cerrarla, pasa a la
  anterior que siga viva.
- El shell de la pestaña termina y la pestaña queda abierta mostrando la salida: deja de
  contar (`exited` no es `null`).
- Se sale de la CLI pero el shell sigue: la pestaña sigue contando hasta que se cierra.
- Recargar el frontend con pestañas vivas: el desktop devuelve el `taskId` en `list()`, pero
  el frontend no reconstruye pestañas desde `list()` (ya pasaba en la 6a): la presencia vuelve
  a la normal hasta que se reabre la pestaña.
- Push de una rama local con otro nombre en el remoto: cuenta la rama remota.
- Varios push seguidos antes de leer: un op por entrada del reflog, en orden.
- El mismo push leído dos veces (por ejemplo, el cursor no llegó a avanzar): mismo id, el
  server lo descarta.
- Sin conexión: los ops esperan en el outbox; el evento local aparece cuando llega el eco del
  server.
- Reflog podado por `git gc` entre lecturas: se pierden esas entradas, sin error.
- Clone sin `origin`: no hay refs que leer, no emite.

## Cambios en las specs normativas

- `shared/api.md`:
  - tabla de ops: fila `git.push` | branch | `branch`, `headSha`, `commits`, `forced`,
    `newBranch`, con sus reglas de validación;
  - visibilidad de ops en el canal WS: `git.push` lo ven todos los miembros;
  - `TerminalPort.open(cli, cols, rows, task?)` y `TerminalInfo.taskId?`;
  - nota sobre la presencia `working`: la publica el desktop mientras hay una pestaña de
    terminal viva ligada a una tarea.
- `shared/entities.md`:
  - tabla `push_cursor`, marcada como solo del SQLite local, junto a `device_workspaces`;
  - `git.pushed` como ejemplo de `verb` en Events.
- Sin tablas ni migraciones nuevas en Postgres.

## Docs

- `docs/ROADMAP.md`: fila de la 6c a ✅ y sección de la fase 6 actualizada; la fase 11 anota
  que el botón **Work on this** ya existe y solo le falta la rama y el contexto.
- `docs/PENDIENTES.md`: indicador de trabajo en las tarjetas del board.
- `AGENTS.md`: en Desktop, el SQLite local suma el cursor de push.

## Pruebas

Desktop (Go), con repos reales en carpetas temporales y un remoto bare local, sin red:

- `Pushes`: punto de partida sin emitir; push normal (cuenta de commits); rama nueva; force
  push; varios push en orden; `push --delete` ignorado; ref sin reflog; sin `origin`.
- `localstore`: migración, leer, guardar y borrar el cursor por workspace.
- Bridge: lectura que encola ops con id determinista y avanza el cursor; releer no duplica;
  sin carpeta vinculada no lee; `TerminalOpen` con `taskID` deja `taskId` en `Info` y en
  `List()`, con título `#<seq> · <CLI>`.

Server:

- Validación de `git.push` (cada caso inválido) y op válido aceptado.
- Evento: textos de rama nueva, force, 1 y n commits; `taskId` con 0, 1 y 2 tareas en la
  rama; en memstore y pgstore (`storetest` si se suma `TasksByBranch`).
- El op llega a todos los miembros por el canal WS.

Frontend (Vitest):

- `deriveEvent` de `git.push`, con los mismos casos de texto y `taskId` que el server.
- Presencia: pestaña de tarea viva publica `working`; al terminar la pestaña vuelve a
  `active`; dos pestañas, manda la última.
- **Work on this**: abre el menú y llama a `open` con la tarea; con pestaña viva la enfoca;
  oculto sin soporte de terminal.
- `TaskDetail`: fila "working on this" con una y dos personas; oculta sin nadie.

## Terminado cuando

- Los tests de server, desktop y frontend pasan, incluidos los de Postgres con
  `TEAMUP_TEST_DB_URL`.
- En la app real, con dos sesiones: **Work on this** en una tarea muestra "Working on #N with
  <CLI>" en Team, el Overview y la tarea de la otra sesión, y desaparece al cerrar la
  pestaña.
- Un push desde la terminal embebida y otro desde Project aparecen una vez cada uno en
  Activity y el Overview de la otra sesión; si la rama es de una tarea, también en esa tarea.
- `shared/api.md`, `shared/entities.md` y los docs están actualizados en la misma rama.

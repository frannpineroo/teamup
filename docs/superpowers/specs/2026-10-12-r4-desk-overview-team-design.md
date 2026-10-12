# R4 · Desk, Overview, Team y Home

Spec de feature que sigue al R2. Es el R4 de `docs/PENDIENTES.md`: el sidebar de Desk deja de
estar vacío (Connected y Branches), las terminales quedan solo como tabs, Overview pasa a ser
un resumen de tareas en filas, Team pasa a ser una app de chat mínima y Home suma un tab
"Start". Toca el frontend y el desktop (un método de git nuevo en `gitsvc` y en el bridge).
El server, [`shared/api.md`](../../../shared/api.md) y
[`shared/entities.md`](../../../shared/entities.md) no cambian: presencia, tareas y chats ya
existen, y el bridge es una API local del dispositivo.

## Contexto

- **Desk.** `views/Desk.tsx` muestra las terminales con `layout` `'sidebar'` (filas en el
  sidebar, `TerminalList`) o `'tabs'` (`TerminalTabs` arriba). La preferencia vive en
  `lib/terminalLayout.ts` (`localStorage`, clave `teamup.terminalLayout`) y se elige en
  Settings → Personalization, que no tiene nada más. Con `'tabs'`, el sidebar de Desk queda
  vacío debajo del `ProjectSwitcher` y Search.
- **Presencia.** `workspace.members` trae por persona `state`, `activity` y `currentTaskId`;
  `lib/privacy.ts` `isOnline` es `active`, `working` o `review`.
- **Git en el desktop.** `gitsvc.AllBranches` lista ramas locales y las de origin sin local
  del mismo nombre, sin fecha ni autor. El frontend hace checkout con `useGitActions()`
  (`store/gitActions.ts`), que muestra un toast al terminar y guarda el error para
  `GitErrorBanner`. `reloadGit` corre al ganar el foco la ventana y después de cada acción.
- **Overview.** `views/Overview.tsx`: encabezado, tarjetas "Online now" (personas y agentes)
  e "In motion" con barra de progreso. No tiene sidebar.
- **Team.** `TeamList` (Groups, People, Agents) en el sidebar; en el centro `ChannelPanel`
  para un grupo o `MemberSession` para una persona: bloque de datos (Now, Working on,
  Progress, Files, Activity), "Open task", "Review changes" para agentes y el chat 1:1
  (`Conversation`).
- **Home.** `views/Home.tsx` sin proyecto: Start, o las terminales como tabs; la única forma
  de volver a Start con terminales abiertas es Ctrl+` (menor del R1).

## Objetivo

- El sidebar de Desk muestra quién trabaja ahora y las ramas con actividad reciente.
- Las terminales se listan solo como tabs; la opción de layout desaparece.
- Overview responde "qué tengo, qué vence y qué se está moviendo", con las filas del R2.
- Team es un chat: barra de una línea y conversación a toda la altura.
- En Home se vuelve a Start con un click.

## Diseño

### Terminales solo como tabs

- Se borran `lib/terminalLayout.ts`, `TerminalLayout`, `layout` y `setLayout` del store de
  terminal, `TerminalList` y sus pruebas. `Desk` deja de recibir `layout` y siempre muestra
  `TerminalTabs`. La clave `teamup.terminalLayout` que haya quedado en `localStorage` se
  ignora.
- Settings → Personalization queda sin contenido, así que se saca de `SettingsNav` y se borra
  `settings/Personalization.tsx`. `'personalization'` sale de `SettingsSection` y la sección
  por defecto de Settings pasa a ser `'account'`.

### Sidebar de Desk

En la vista `terminal` con proyecto, debajo de Search, dos `SideSection`: Connected y
Branches, en ese orden. Componentes nuevos en `shared/components`: `ConnectedList` y
`RecentBranches`.

**Connected**

- Filas: miembros `kind: 'human'`, distintos del usuario actual, con `isOnline(state)`. Orden
  por nombre (`displayName`).
- Cada fila: el `Presence` (punto de estado), el nombre y una segunda línea gris: `#seq
  Título` de `currentTaskId` si existe y la tarea está en el índice; si no, `activity`.
- Click: `openMember(id)`, que abre Team con esa persona y su chat 1:1.
- Sin filas: "Nobody else online."
- El título de la sección lleva el conteo, como el resto de `SideSection`.

**Branches**

- Desktop: método nuevo `gitsvc.(*Service).RecentBranches(ctx, limit int) ([]RecentBranch,
  error)`, expuesto como `Bridge.GitRecentBranches(limit int)` y en el cliente como
  `client.git.recentBranches(limit)`.
  - Corre `git for-each-ref --sort=-committerdate` sobre `refs/heads` y `refs/remotes/origin`
    con nombre, `HEAD`, `authorname` y `committerdate:iso-strict`.
  - Ignora `origin/HEAD` y, como `AllBranches`, una rama de origin que tiene local del mismo
    nombre: aparece una sola vez, como local.
  - Devuelve como mucho `limit` ramas: `{ name, remote, current, author, committedAt }`, con
    `name` igual que en `AllBranches` (`main`, `origin/feature`).
  - `AllBranches` no cambia.
- Frontend: las 5 primeras. Cada fila: nombre, autor y edad corta del último commit
  (`now`, `5m`, `2h`, `3d`, `4w`, `1y`; helper puro en `lib/`). La rama actual va marcada (`on`) y
  click sobre ella no hace nada. Click en otra rama: `useGitActions().checkout(name)`, el
  mismo flujo que `BranchPicker` (una rama `origin/x` crea la `x` local que la sigue); el
  toast de éxito es el de siempre.
- Si el checkout falla, debajo de la sección aparece `GitErrorBanner` con ese error, como en
  el panel Git, y se cierra igual.
- Mientras corre una acción de git (`busy`), las filas quedan deshabilitadas.
- Recarga: al montar y cada vez que cambian la rama de `gitFolder` o `gitChanges`, que ya
  cambian al ganar el foco y después de checkout, fetch, pull, push o commit.
- La sección no se muestra si la carpeta no está vinculada (`gitFolder` distinto de
  `linked`), fuera del desktop o si `recentBranches` falla.

### Home: tab Start

- `TerminalTabs` recibe una prop opcional `start: { on: boolean; onSelect(): void }`. Con
  ella, la barra empieza con un tab fijo "Start", sin `×`, marcado cuando `on`.
- `Home` la pasa: click en Start muestra Start sin cerrar las terminales; elegir un tab de
  terminal vuelve a ellas. Ctrl+` sigue alternando, y abrir una terminal nueva la muestra,
  como hoy.
- En Desk con proyecto no hay tab Start: sin terminales ya se muestra Start.

### Overview

- Sin sidebar, como hoy.
- Encabezado: nombre del proyecto, rama y "N online · M in motion".
- Tres secciones, cada fila con el `TaskRow` del R2; click abre la tarea:
  - **My tasks:** el usuario actual está en `participantIds` y `status` no es `completed`.
    Orden: prioridad (`urgent`, `high`, `medium`, `low`, `none`), después `seq`.
  - **Due soon:** `dueDate` vencida o dentro de los próximos 7 días (hoy incluido), `status`
    no es `completed`. Orden por `dueDate`, después `seq`. Usa los helpers de fecha de
    `lib/due`.
  - **In motion:** `status` es `in_progress` o `review`. Orden por `updatedAt`, la más reciente
    primero.
- Una tarea puede aparecer en más de una sección.
- Sección vacía: "No open tasks assigned to you.", "Nothing due this week.", "No tasks in
  motion."
- Se van "Online now", las tarjetas y la barra de progreso.

### Team

- **Sidebar:** Groups y People como hoy; se borra la sección Agents de `TeamList`.
- **Barra superior,** fija, de una línea (componente nuevo `TeamHeader`):
  - Persona: `Presence`, nombre, `state` y, si `currentTaskId` está en el índice, "working on
    #seq Título" como link que hace `openTask`.
  - Grupo: "# título · N members".
- **Conversación** a toda la altura debajo de la barra, con el composer fijo abajo. Los
  mensajes seguidos del mismo autor con menos de 5 minutos entre uno y el siguiente forman un
  grupo: nombre y hora solo en el primero. Menciones, no leídos, drafts y envío no cambian:
  es el mismo `Conversation`, cambia su presentación. `ChannelPanel` usa la misma barra y el
  mismo layout.
- **`MemberSession`** queda como barra + chat: se borran el bloque de datos, "Open task",
  "Review changes" y la nota de agentes. Abierto sobre uno mismo o sobre un agente (por
  ejemplo desde ⌘K), muestra solo la barra.

## Errores y bordes

- `recentBranches` falla, no hay repo o la carpeta no está vinculada: no hay sección Branches,
  sin mensaje.
- Checkout fallido: `GitErrorBanner` debajo de Branches, con el mismo texto que en el panel
  Git.
- Un repo sin commits devuelve lista vacía: la sección no se muestra.
- Una rama con `currentTaskId` de una tarea borrada: Connected y la barra de Team caen a
  `activity` o no muestran el link.
- Connected, Overview y Team solo leen el store local: no hay errores nuevos.

## Tests

**Desktop (Go)**

- `gitsvc`: `RecentBranches` ordena por fecha de commit, respeta `limit`, deduplica
  local/origin, ignora `origin/HEAD`, marca la actual y devuelve autor y fecha. Con repos
  reales temporales, como las pruebas de `AllBranches`.
- `bridge`: `GitRecentBranches` aparece en la lista de métodos y devuelve lo del servicio.

**Frontend (vitest)**

- Edad corta: límites de cada unidad.
- `ConnectedList`: filtra al usuario actual, a los agentes y a los offline; línea de tarea o
  actividad; click abre Team en esa persona; vacío.
- `RecentBranches`: muestra 5 en orden, marca la actual, click hace checkout, la actual no,
  error muestra el banner, oculta sin carpeta vinculada.
- No queda layout de terminal: Desk siempre con tabs; Settings sin Personalization.
- Home: tab Start sin `×`, muestra Start y vuelve a la terminal elegida.
- Overview: filtros y orden de las tres secciones, tarea en dos secciones, vacíos.
- Team: barra de persona (con y sin tarea) y de grupo, link a la tarea, agrupado de mensajes
  por autor y 5 minutos, sin Agents, sin chat para uno mismo.

## Fuera de alcance

- Worktrees al estilo Orca (fase propia).
- `•••` por rama, borrar ramas, crear rama desde la sección Branches.
- Notificaciones cuando alguien se conecta.
- Contenido nuevo de Personalization (colores de acento, idioma, etc.).
- Rediseño de Start.
- Cambios de server o de `shared/`.

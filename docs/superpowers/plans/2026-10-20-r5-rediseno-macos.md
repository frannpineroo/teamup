# R5 · Rediseño macOS — Plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: superpowers:executing-plans (el usuario implementa en
> la sesión, sin subagentes por tarea; revisión final de rama con un subagente nuevo). Los
> pasos usan checkbox (`- [ ]`).

**Objetivo:** toda la app de escritorio con el lenguaje visual de las maquetas (oscuro neutro,
fuente del sistema, color solo con significado, íconos de línea), ventana de Mac con barra de
título propia, Desk vacío que invita a trabajar y Tasks con filtros guardados y agrupado.

**Arquitectura:** los tokens de `:root` en `index.css` cambian de valor y suman una variante
clara bajo `[data-theme="light"]`; `lib/theme.ts` decide el tema (System/Dark/Light) y lo pone
en `<html data-theme>`. Los íconos de `ui.tsx` se redibujan en 24 px con un trazo. Un
`TitleBar` nuevo es la región de arrastre de la ventana (Wails v3, `--wails-draggable`) con los
toggles de sidebar y panel; el riel pierde Panel y Settings y gana el `ProfileMenu`. Desk
dentro de un proyecto muestra `DeskEmpty`; Start queda en Home. Tasks suma `due` y `group` a
`TaskQuery`, un sidebar nuevo (`TaskNav`) y la lista agrupada (`TaskGroups`).

**Stack:** React 19 + TypeScript, Vitest + Testing Library (jsdom), oxlint; Go (Wails v3
beta.17) solo para las opciones de ventana. Comandos desde `frontend/`: `npx vitest run`,
`npx tsc -b`, `npm run lint`; desde `desktop/`: `go test ./...`.

**Spec:** `docs/superpowers/specs/2026-10-20-r5-rediseno-macos-design.md` (maquetas en
`docs/superpowers/specs/2026-10-20-r5-rediseno-macos/`).

## Restricciones globales

- Server, bridge, `shared/api.md` y `shared/entities.md` no cambian. En Go solo cambia
  `desktop/cmd/teamup/main.go` (opciones de ventana).
- Sin dependencias nuevas (ni npm ni Go). Los íconos son SVG propios en `ui.tsx`.
- Componentes en `frontend/src/shared/components/`; las vistas solo componen
  (`views/views.test.ts`).
- Textos de UI en inglés; comentarios de código en inglés; docs en español.
- Valores de referencia (tema oscuro): contenido `#1b1b1b`, sidebars `#171717`, riel y barra
  de título `#141414`, hover `#262626`, selección `#2c2c2c`, líneas `#262626`, texto
  `#ececec` / `#a3a3a3` / `#6e6e6e`; ámbar `#e3b341` (en curso), azul `#4c8dff` (review o
  novedad), verde `#3fb97f` (trabajando ahora / éxito), rojo `#e5534b` (error / Urgent).
- Fuente de la interfaz: `-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
  monospace (`ui-monospace, "SF Mono", Menlo, monospace`) solo en terminales, diffs, código,
  rutas y hashes. Filas ≈ 40 px con texto de 15 px; títulos de vista 24 px semibold; radio de
  fila 10 px. Íconos: `viewBox="0 0 24 24"`, trazo 1.6.
- Un solo botón destacado por pantalla: píldora clara (`#ececec` sobre texto `#111`).
- Color solo con significado. Etiquetas: punto de su color + texto en gris, nunca bloque de
  fondo. Prioridad: ícono de barras gris; solo Urgent en rojo.
- Textos exactos: "What are we working on in <proyecto>?", "Pick up a task", "Work on this",
  "All tasks", "Assigned to me", "Due this week", "Labels", "Recent", "Group: Status",
  "Group: None", "Appearance", "System", "Dark", "Light", "Sign out".
- La UI sigue mínima: sin botones de volver extra ni avisos de salida.
- Una tarea = un commit local, mensaje en español terminado en `(R5)`, con la línea
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Al final de cada tarea con cambios visibles: `desktop/scripts/build-frontend.sh` y relanzar
  el desktop.

## Foco de revisión

1. Tema *System*: cambiar el modo de macOS con la app abierta cambia el tema sin recargar
   (test en Tarea 1).
2. *Due this week* un domingo, y con fechas `YYYY-MM-DD` en hora local: una tarea que vence
   hoy entra, una que venció ayer no, una del lunes siguiente no (test en Tarea 6).
3. *Recent* con una tarea borrada o de otro proyecto: no aparece y no rompe (test en Tarea 6).
4. Abrir una tarea sin hilo (sin mensajes) no manda `thread.read`; con mensajes sin leer, lo
   manda una vez (test en Tarea 7).
5. Desk vacío sin soporte de terminal o sin CLIs detectadas: no muestra botones que no
   funcionan; sin tareas abiertas no muestra "Pick up a task" (test en Tarea 5).

---

### Tarea 1: Tokens, tipografía y tema

**Files:**
- Modify: `frontend/src/index.css` (`:root`, `html, body, #root`, reglas que fijan
  `font-family: var(--mono)` en UI que no es código)
- Modify: `frontend/index.html` (sale el `<link>` de IBM Plex Mono y su `preconnect`)
- Create: `frontend/src/lib/theme.ts`, `frontend/src/lib/theme.test.ts`
- Create: `frontend/src/shared/components/settings/Appearance.tsx`
- Modify: `frontend/src/types.ts` (`SettingsSection` suma `'appearance'`),
  `frontend/src/shared/components/SettingsNav.tsx`, `frontend/src/views/Settings.tsx`,
  `frontend/src/main.tsx` (aplica el tema antes del primer render)
- Test: `frontend/src/views/Settings.test.tsx` (o el test de Settings que exista)

**Interfaces:**
- Produces:
  ```ts
  // lib/theme.ts
  export type ThemePref = 'system' | 'dark' | 'light'
  export function loadTheme(): ThemePref            // localStorage 'teamup.theme', default 'system'
  export function saveTheme(pref: ThemePref): void
  /** Sets <html data-theme="dark|light"> now and, for 'system', on every OS change. Returns the unsubscribe. */
  export function applyTheme(pref: ThemePref): () => void
  ```
  Tokens nuevos en `:root` (sobre los nombres de hoy, que se mantienen): `--bg` (contenido),
  `--bg-side`, `--bg-rail`, `--hover`, `--sel`, `--line`, `--text`, `--text-2`, `--text-3`,
  `--amber`, `--blue`, `--green`, `--danger`, `--font`, `--mono`, `--radius` (10px),
  `--row` (40px). `--bg-1/-2/-3`, `--accent`, `--live` siguen existiendo apuntando a los
  nuevos para no romper reglas viejas hasta que cada tarea las reemplace.

- [ ] **Step 1: Tests de `theme`**

`lib/theme.test.ts`: con un `matchMedia` falso que se puede disparar:
- `loadTheme()` sin nada guardado → `'system'`; con `'light'` guardado → `'light'`; con basura → `'system'`.
- `applyTheme('dark')` → `document.documentElement.dataset.theme === 'dark'`.
- `applyTheme('system')` con `(prefers-color-scheme: light)` en `true` → `'light'`; disparar el
  cambio a `false` → `'dark'` sin volver a llamar `applyTheme`; después de llamar el unsubscribe,
  otro cambio no toca `dataset.theme`.

Run (desde `frontend/`): `npx vitest run src/lib/theme.test.ts` → FAIL (no existe).

- [ ] **Step 2: Implementar `lib/theme.ts`** con las firmas de **Interfaces**; `localStorage`
  entre `try/catch` como `lib/taskQuery.ts`.

Run: `npx vitest run src/lib/theme.test.ts` → PASS.

- [ ] **Step 3: Test de Appearance en Settings**

Abrir Settings, elegir la sección "Appearance" del sidebar: hay un grupo de radios
"System" / "Dark" / "Light" con "System" marcado; elegir "Light" deja
`document.documentElement.dataset.theme === 'light'` y `localStorage['teamup.theme'] === 'light'`.

Run → FAIL.

- [ ] **Step 4: Sección Appearance**

`SettingsSection` suma `'appearance'`; `SettingsNav` la lista en "App" después de "Account";
`Settings.tsx` la monta; `Appearance.tsx` usa `loadTheme`/`saveTheme`/`applyTheme`.
`main.tsx` llama `applyTheme(loadTheme())` antes de `createRoot`.

Run → PASS.

- [ ] **Step 5: Tokens y tipografía**

`:root` con los valores de **Restricciones globales** como tema oscuro (también bajo
`[data-theme="dark"]`); `[data-theme="light"]` redefine los mismos tokens (blanco para
contenido, `#f3f3f5` sidebars, texto `#1d1d1f` / `#55555a` / `#8e8e93`, mismos colores de
significado ajustados para contraste sobre blanco). `html, body, #root`: `font-family: var(--font)`,
`font-size: 14px`. Las reglas de UI que hoy fuerzan `var(--mono)` pasan a `var(--font)`; las de
código (terminal, diff, `CodeLines`, rutas, hashes, `pr-where`, `anchor-link`) quedan en
`var(--mono)`. Sacar IBM Plex de `index.html`.

- [ ] **Step 6: Correr todo, rebuild y commit**

Run: `npx vitest run && npx tsc -b && npm run lint` → PASS.

```bash
git add frontend/index.html frontend/src
git commit -m "feat(frontend): tokens nuevos, fuente del sistema y tema System/Dark/Light (R5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 2: Íconos de línea y `Button`

**Files:**
- Modify: `frontend/src/shared/components/ui.tsx` (`icons`), `frontend/src/index.css`
  (`.button*`, `svg` de íconos)
- Modify: `frontend/src/shared/components/Button.tsx` solo si hace falta una clase nueva
- Test: `frontend/src/shared/components/icons.test.tsx` (nuevo), `Button.test.tsx`

**Interfaces:**
- Produces: `icons` con todas las claves de hoy redibujadas en `viewBox="0 0 24 24"` y las
  nuevas `plus`, `search`, `bell`, `filter`, `tag`, `person`, `clock`, `branch`, `pr`,
  `sidebarLeft`, `sidebarRight`, `terminal`, `list`, `board`, `priority` (barras),
  `check`, `chevronDown`. Estilo común: `fill="none"`, `stroke="currentColor"`,
  `stroke-width` 1.6, `stroke-linecap`/`linejoin` `round` (en CSS `.icon svg` o en cada
  `<svg>`).
- `Button` mantiene su API; `variant="primary"` es la píldora clara, `default` es gris neutro
  (`--sel` de fondo, sin borde), `ghost` es solo texto/ícono, `danger` es texto rojo.

- [ ] **Step 1: Test de íconos**

`icons.test.tsx`: renderizar cada valor de `icons`; todos tienen `viewBox="0 0 24 24"` y
ningún `fill` distinto de `none` en sus trazos (salvo los que se declaren `filled` a propósito
en una lista del test, p. ej. el punto de no leído). Las claves nuevas de **Interfaces**
existen.

Run: `npx vitest run src/shared/components/icons.test.tsx` → FAIL.

- [ ] **Step 2: Redibujar `icons`** con la geometría de las maquetas (`tasks.html`,
  `desk-vacio.html`) para riel y sidebar; el resto, mismo estilo.

Run → PASS.

- [ ] **Step 3: `Button`**

`Button.test.tsx` ya fija variantes y tamaños; sumar: `variant="primary"` lleva la clase
`primary` y, con `size="sm"`, `sm`. CSS: `.button` con `border-radius: 999px` en `primary`,
`8px` en el resto; alturas 32 px (`sm` 28 px); peso 550.

Run: `npx vitest run src/shared/components/Button.test.tsx src/shared/components/buttons.test.ts` → PASS.

- [ ] **Step 4: Correr todo, rebuild y commit**

```bash
git add frontend/src
git commit -m "feat(frontend): íconos de línea de 24 px y botones en píldora (R5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 3: Ventana, barra de título, riel y menú de perfil

**Files:**
- Modify: `desktop/cmd/teamup/main.go` (opciones de ventana de Mac)
- Create: `frontend/src/shared/components/TitleBar.tsx`, `ProfileMenu.tsx`,
  `ProfileMenu.test.tsx`
- Modify: `frontend/src/App.tsx`, `frontend/src/views/Home.tsx` (o donde se monta Home),
  `frontend/src/shared/components/Rail.tsx`, `frontend/src/index.css`
- Modify: `frontend/src/store/selectors.ts` (`needsReviewCount`), tests de layout
  (`frontend/src/layout.test.tsx`), `Sidebar.test.tsx` si mira Settings en el riel

**Interfaces:**
- Consumes: `icons.sidebarLeft`, `icons.sidebarRight` (Tarea 2); `needsReview` (fase 12).
- Produces:
  ```ts
  // TitleBar.tsx — the window's drag region; buttons inside are no-drag.
  export function TitleBar(props: { sidebarOpen: boolean; onToggleSidebar(): void; panelOpen?: boolean; onTogglePanel?(): void }): JSX.Element
  // ProfileMenu.tsx — initials button at the bottom of the rail (and on Home).
  export function ProfileMenu(props: { onSettings(): void; selected: boolean }): JSX.Element
  // store/selectors.ts
  export function needsReviewCount(prs: PullRequest[], viewerId: string): number
  ```
- Go:
  ```go
  application.WebviewWindowOptions{
      Title: "teamup", Width: 1280, Height: 800, URL: "/",
      Mac: application.MacWindow{
          TitleBar:                application.MacTitleBarHiddenInset,
          InvisibleTitleBarHeight: 40,
          Backdrop:                application.MacBackdropNormal,
      },
  }
  ```
  (si algún nombre difiere en v3.0.0-beta.17, usar el equivalente del paquete `application`
  y dejar un `Ruling:` en el ledger).

- [ ] **Step 1: Tests**

- `ProfileMenu.test.tsx`: clic en el botón con `aria-label="Account"` abre un `menu` con el
  nombre y el email del usuario, `menuitem` "Settings" y "Sign out"; "Settings" llama
  `onSettings`; "Sign out" llama `signOut` de la sesión; `Escape` lo cierra.
- `layout.test.tsx`: el riel (`nav "Views"`) lista Desk, Overview, Tasks, Reviews, Team,
  Database y después el botón "Account"; ya no hay botones "Panel" ni "Settings" en el riel.
  La barra de título (`role="banner"`, `aria-label="Title bar"`) tiene "Toggle sidebar" y
  "Toggle panel" con `aria-pressed`; "Toggle panel" oculta y muestra el panel derecho.
  Abrir Settings desde el menú deja el botón "Account" con `aria-current="page"`.
- `selectors.pr.test.ts`: `needsReviewCount` cuenta solo las PRs donde `needsReview` es true.
- El riel muestra un punto en Reviews (`aria-label` del botón "Reviews, needs your review")
  cuando `needsReviewCount > 0`.

Run → FAIL.

- [ ] **Step 2: Implementar**

`TitleBar`: `<header role="banner" aria-label="Title bar" class="titlebar">` de 40 px, fondo
`--bg-rail`, con `style={{ '--wails-draggable': 'drag' }}`; deja 78 px libres a la izquierda
para los semáforos; botón "Toggle sidebar" a la izquierda y "Toggle panel" a la derecha (solo
si recibe `onTogglePanel`), ambos con `--wails-draggable: no-drag`. `App.tsx` la monta arriba
de `.body` y le pasa los toggles que hoy viven en `Rail`. `Rail`: sale `Panel` y el item
`settings`; abajo `ProfileMenu`, `selected={view === 'settings'}`,
`onSettings={() => openView('settings')}`; Reviews con punto azul. Home monta `TitleBar` sin
panel y `ProfileMenu` en su esquina inferior izquierda (en Home "Settings" abre la sección
Account/Appearance que no depende de proyecto, como hoy). `main.go` con las opciones de
**Interfaces**.

Run: `npx vitest run && npx tsc -b && npm run lint` (frontend) y `go build ./... && go test ./...`
(desktop) → PASS.

- [ ] **Step 3: Rebuild, relanzar y comprobar a ojo** que los semáforos quedan sobre la barra,
  que la ventana se arrastra desde la barra y que los botones de la barra responden.

- [ ] **Step 4: Commit**

```bash
git add desktop/cmd/teamup/main.go frontend/src
git commit -m "feat: barra de título de Mac, riel con menú de perfil y punto de reviews (R5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 4: Shell — sidebars, panel derecho, avisos y diálogos

**Files:**
- Modify: `frontend/src/index.css` (`.rail`, `.sidebar`, `.side-*`, `.side-section`,
  `.right-panel`, `.git-*`, `.changes-*`, `.toasts`, `.notifications`, `.modal*`,
  `.palette*`, menús)
- Modify: `frontend/src/shared/components/Sidebar.tsx` (cabecera: nombre del proyecto grande
  con su menú y, a la derecha, el botón de búsqueda), `ProjectSwitcher.tsx`, `SideSection.tsx`,
  `RightPanel.tsx` (segmento Files / Git), `Overlays.tsx`, `Notifications.tsx`
- Test: los existentes de esos componentes

**Interfaces:**
- Consumes: tokens (Tarea 1), `icons` (Tarea 2).
- Produces: clases de shell que las tareas siguientes reutilizan: `.row` (fila de 40 px con
  hover píldora), `.row.on`, `.section-head` (encabezado gris con contador a la derecha),
  `.segmented` (control segmentado), `.pill-chip` (filtro en píldora con borde sutil),
  `.state-icon` con modificadores `backlog | in_progress | review | completed` (círculo
  punteado gris, ámbar 40 %, azul 75 %, check verde).

- [ ] **Step 1: Test del segmento del panel derecho**

`RightPanel.test.tsx`: el panel tiene un `tablist` "Panel" con `tab` "Files" y "Git"; elegir
"Git" muestra el `GitPanel`. (Ajustar el test actual si hoy usa otros roles.)

Run → FAIL si la estructura cambia; si ya pasa, el paso solo fija el contrato.

- [ ] **Step 2: Estilos y estructura del shell** según `tasks.html`: sidebar `--bg-side` con
  borde derecho de 1 px `--line`; nombre del proyecto a 19 px semibold; secciones con
  `.section-head`; filas `.row`; panel derecho `--bg-side` con borde izquierdo y `.segmented`;
  `GitPanel` con la rama y `↑N ↓N` en una línea, el mensaje en caja `#222` redondeada, el
  `SplitAction` como píldora clara, cambios con letra M/A/D en ámbar/verde/rojo. Toasts
  (`.toasts`) arriba al centro, píldora de 10 px de radio, verde para éxito y rojo para error;
  `Notifications` abajo a la derecha con la misma píldora neutra. Diálogos (`.modal`) con
  radio 14 px, sombra de Mac y botones a la derecha; la paleta (⌘K) igual.

- [ ] **Step 3: Correr todo, rebuild, relanzar y commit**

Run: `npx vitest run && npx tsc -b && npm run lint` → PASS.

```bash
git add frontend/src
git commit -m "feat(frontend): sidebars, panel derecho, avisos y diálogos con el estilo de Mac (R5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 5: Desk vacío dentro de un proyecto

**Files:**
- Create: `frontend/src/lib/pickUp.ts`, `frontend/src/lib/pickUp.test.ts`
- Create: `frontend/src/shared/components/DeskEmpty.tsx`, `DeskEmpty.test.tsx`
- Modify: `frontend/src/views/Desk.tsx` (prop `empty`), `frontend/src/App.tsx`
  (`<MemoDesk … empty="project" />`), `frontend/src/views/Home.tsx` (sigue con Start),
  `frontend/src/shared/components/Sidebar.tsx` (sidebar de Desk: Terminals, Working now,
  Recent branches con el estilo de Tarea 4), `frontend/src/index.css`

**Interfaces:**
- Consumes: `useWorkOnTask(task)` (`store/workOnTask.ts`, fase 11), `client.terminal.clis()`,
  `client.terminal.supported()`, `terminal.openTab(cli)` (shell = `''`), `index.prsById`,
  `PullRequest.verdicts` (fase 12).
- Produces:
  ```ts
  // lib/pickUp.ts
  /** Open tasks where `me` takes part: changes requested on their open PR first, then
   * in_progress, review, backlog; newest update first inside each; at most `limit`. */
  export function pickUpTasks(tasks: Task[], prsById: ReadonlyMap<string, PullRequest>, me: string, limit = 5): Task[]
  // DeskEmpty.tsx
  export function DeskEmpty(): JSX.Element
  // Desk.tsx
  export function Desk(props: { visible: boolean; start?: StartTab; empty?: 'start' | 'project' }): JSX.Element // default 'start'
  ```
  "Cambios pedidos" = la PR actual de la tarea está `open` o `draft` y tiene algún veredicto
  `rejected` no `stale`.

- [ ] **Step 1: Tests de `pickUpTasks`**

`lib/pickUp.test.ts` con `task()` y un `PullRequest` de view model armado a mano:
- excluye `completed` y las tareas donde `me` no está en `participantIds`;
- orden: la de cambios pedidos primero aunque sea `backlog`; después `in_progress`,
  `review`, `backlog`; dentro del grupo, `updatedAt` más nuevo primero;
- un veredicto `rejected` con `stale: true` no cuenta como cambios pedidos;
- `limit` corta en 5 por defecto.

Run: `npx vitest run src/lib/pickUp.test.ts` → FAIL.

- [ ] **Step 2: Implementar `lib/pickUp.ts`** → PASS.

- [ ] **Step 3: Tests de `DeskEmpty`**

`DeskEmpty.test.tsx` (con `bootWorkspace`, workspace "teamup"):
- muestra el heading "What are we working on in teamup?";
- con `clis` `[{id:'claude', name:'Claude Code', installed:true}, {id:'codex', name:'Codex', installed:true}]`
  muestra los botones "Claude Code" (clase `primary`), "Codex" y "Shell"; clic en "Codex" llama
  `client.terminal.open` con `'codex'`; "Shell" con `''`; las CLIs no instaladas no aparecen;
- con `terminal.supported()` en `false` no hay botones de CLI ni "Shell";
- con tareas del usuario abiertas muestra la sección "Pick up a task" con una fila por tarea
  y su botón "Work on this"; sin tareas, no hay sección.

Run → FAIL.

- [ ] **Step 4: Implementar `DeskEmpty`** según `desk-vacio.html` (ícono `terminal` de 44 px,
  heading de 28 px peso 500, botones en fila, lista de hasta 5 filas `.row` con el ícono de
  estado, `#N`, título y "Work on this" que abre el menú de CLIs de `WorkOnThis`/`CliMenu` y
  sigue el flujo de `useWorkOnTask`). `Desk` con `empty="project"` y sin pestañas muestra
  `DeskEmpty`; con `empty="start"` (Home) muestra `Start` como hoy.

Run: `npx vitest run src/shared/components/DeskEmpty.test.tsx src/views` → PASS. Ajustar los
tests de Desk que esperaban Start dentro de un proyecto.

- [ ] **Step 5: Correr todo, rebuild, relanzar y commit**

```bash
git add frontend/src
git commit -m "feat(frontend): Desk vacío de proyecto con CLIs y tareas para retomar (R5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 6: Consulta de tareas — vence esta semana, agrupado y recientes

**Files:**
- Modify: `frontend/src/lib/taskQuery.ts`, `frontend/src/lib/taskQuery.test.ts`
- Create: `frontend/src/lib/recentTasks.ts`, `frontend/src/lib/recentTasks.test.ts`
- Modify: `frontend/src/lib/due.ts` (si ahí vive el manejo de fechas) y su test

**Interfaces:**
- Produces:
  ```ts
  // lib/taskQuery.ts
  export type TaskDue = 'any' | 'week'
  export type TaskGroup = 'status' | 'none'
  // TaskQuery suma: due: TaskDue; group: TaskGroup  (DEFAULT: 'any', 'status'; se guardan)
  export type SavedFilter = 'all' | 'mine' | 'week'
  export function savedFilterOf(q: TaskQuery): SavedFilter | null   // null = filtros a mano
  export function applySavedFilter(q: TaskQuery, f: SavedFilter): TaskQuery
  export function groupByStatus(tasks: Task[]): { status: TaskStatus; tasks: Task[] }[] // orden: review, in_progress, backlog, completed; grupos vacíos fuera
  // lib/due.ts
  /** Due today through this week's Sunday, local time; never completed tasks. */
  export function dueThisWeek(task: Task, now?: Date): boolean
  // lib/recentTasks.ts — per device and per workspace, newest first, at most 5.
  export function loadRecentTasks(workspaceId: string): string[]
  export function noteRecentTask(workspaceId: string, taskId: string): string[]
  ```
  `savedFilterOf`: `'all'` si `assignee === 'anyone' && due === 'any'`; `'mine'` si
  `assignee === 'me' && due === 'any'`; `'week'` si `due === 'week' && assignee === 'anyone'`;
  si no, `null`. `applySavedFilter` toca solo `assignee` y `due`. `isFiltered` cuenta `due`.

- [ ] **Step 1: Tests**

- `taskQuery.test.ts`: `loadTaskQuery` sin `due`/`group` guardados → `'any'`/`'status'`;
  basura → defaults; `saveTaskQuery` guarda los dos; `queryTasks` con `due: 'week'` filtra con
  `dueThisWeek`; `savedFilterOf`/`applySavedFilter` ida y vuelta para los tres;
  `groupByStatus` da el orden de **Interfaces** y omite grupos vacíos.
- `due.test.ts`: con `now` = domingo 2026-10-25 12:00 local, vence `2026-10-25` → true,
  `2026-10-24` → false, `2026-10-26` → false; con `now` = miércoles 2026-10-21, `2026-10-25`
  → true; tarea `completed` → false; sin `dueDate` → false.
- `recentTasks.test.ts`: `noteRecentTask` pone la tarea primera, sin duplicados, corta en 5;
  separado por workspace; `localStorage` que tira → `[]` sin romper.

Run: `npx vitest run src/lib` → FAIL.

- [ ] **Step 2: Implementar** las firmas de **Interfaces**.

Run: `npx vitest run src/lib && npx tsc -b` → PASS.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/lib
git commit -m "feat(frontend): consulta de tareas con vence esta semana, agrupado y recientes (R5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 7: Tasks como en la maqueta — sidebar, lista agrupada y no leídos

**Files:**
- Create: `frontend/src/shared/components/TaskNav.tsx` (reemplaza a `TaskList.tsx`, que se
  borra con su test; los casos que sigan valiendo pasan a `TaskNav.test.tsx`)
- Create: `frontend/src/shared/components/TaskGroups.tsx`, `TaskGroups.test.tsx`
- Modify: `frontend/src/shared/components/Sidebar.tsx`, `TaskRow.tsx`, `TaskFilters.tsx`
  (chips en píldora, chip "Group: …"), `PriorityPill.tsx` (`PriorityDot` → ícono de barras),
  `TaskBoard.tsx`/`TaskCard.tsx` (estilo), `frontend/src/views/Tasks.tsx`
- Modify: `frontend/src/store/workspace.tsx` (`taskUnread`, `noteRecentTask` al abrir una
  tarea), `frontend/src/store/selectors.ts`, `frontend/src/shared/components/TaskThread.tsx`
  (marca leído), `frontend/src/index.css`

**Interfaces:**
- Consumes: Tarea 6 (`savedFilterOf`, `applySavedFilter`, `groupByStatus`, `dueThisWeek`,
  `loadRecentTasks`, `noteRecentTask`), `.row`/`.section-head`/`.state-icon` (Tarea 4),
  `buildUnread` y la acción `mark-read` (fase 5), `taskThreadId` (fase 12).
- Produces:
  ```ts
  // Store / Domain suman
  taskUnread: Record<string, Unread>   // by task id, from each task's thread
  recentTaskIds: string[]
  // TaskGroups.tsx
  export function TaskGroups(props: { tasks: Task[] }): JSX.Element
  ```
  `taskUnread` usa `buildUnread` sobre los hilos `thread-task-<id>` que existen, en un
  `useMemo` aparte del `unread` de Team (Team no cuenta mensajes de tareas).

- [ ] **Step 1: Tests**

- `TaskNav.test.tsx`: el sidebar de Tasks muestra "All tasks", "Assigned to me" y
  "Due this week" con sus contadores (sobre todas las tareas, no sobre la consulta); clic en
  "Assigned to me" deja `taskQuery.assignee === 'me'` y lo marca `aria-current`; sección
  "Labels" con cada etiqueta y su contador, clic filtra por esa etiqueta; sección "Recent" con
  las tareas abiertas antes (abrir dos tareas → aparecen en orden inverso), con un punto
  (`aria-label` "unread") en la que tiene mensajes sin leer; una tarea borrada no aparece.
- `TaskGroups.test.tsx`: con `group: 'status'` hay `region`s "In review", "In progress",
  "Backlog" (y "Completed" si hay) con contador; cada encabezado tiene "New task in <grupo>"
  que abre Create task con ese estado; con `group: 'none'` (chip "Group: None") la lista es
  plana como hoy.
- Marcar leído: abrir una tarea con mensajes sin leer en su hilo manda un `thread.read`; abrir
  una tarea sin hilo no manda nada; volver a renderizar no lo repite.
- Prioridad: `PriorityDot` de `urgent` tiene la clase `urgent` (rojo); `high`/`medium`/`low`
  son grises con 3/2/1 barras (`data-level`).

Run → FAIL.

- [ ] **Step 2: Implementar** `TaskNav`, `TaskGroups`, `taskUnread`, `recentTaskIds`
  (`openTask` llama `noteRecentTask(workspace.id, id)`), `TaskThread` despacha
  `mark-read` con su hilo al montarse y al llegar mensajes, la cabecera de Tasks con título
  de 24 px, segmento List/Board y el botón destacado "New task", y filas según `tasks.html`
  (estado, `#N`, título, meta a la derecha: quién trabaja ahora en verde, etiqueta como punto +
  texto gris, PR, fecha, avatar). Board y detalle de tarea con el mismo lenguaje (tarjetas sin
  borde fuerte, encabezados de bloque `.section-head`).

Run: `npx vitest run && npx tsc -b && npm run lint` → PASS.

- [ ] **Step 3: Rebuild, relanzar y commit**

```bash
git add frontend/src
git commit -m "feat(frontend): Tasks con filtros guardados, etiquetas, recientes y lista agrupada (R5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 8: Resto de las vistas

**Files:**
- Modify: `frontend/src/index.css` y, donde haga falta estructura, `views/Overview.tsx`,
  `views/Team.tsx` (`TeamHeader`, `Channels`, `Conversation`, `MemberSession`), `views/Reviews.tsx`
  (`ReviewList`, `PrReview`, `PrHeader`, `PrFileDiff`, `VerdictChips`, `PrCard`, `TaskThread`),
  `views/Database.tsx` (`DatabasePage`, `SchemaBar`, `SchemaTableList`), `views/Settings.tsx` y
  `settings/*`, `views/FileView.tsx`, `Start.tsx`, `BootScreen.tsx` (login y carga),
  `TerminalTabs.tsx`
- Test: los existentes de cada vista

**Interfaces:**
- Consumes: tokens, íconos, `Button` y clases de shell (Tareas 1-4).

- [ ] **Step 1: Aplicar el lenguaje** a cada vista sin cambiar roles ni nombres accesibles:
  títulos de 24 px, filas `.row`, encabezados `.section-head`, un solo botón `primary` por
  pantalla (Overview: ninguno; Team: "Send" del composer; Reviews: "Approve" si aplica, si no
  ninguno; Database: ninguno; Settings: el de guardar de cada sección; Start: "Open folder";
  login: "Sign in"), composer de chat y de comentarios como caja redondeada flotante (como el
  de Codex), diff y código en `--mono`, veredictos como píldoras con punto de color, pestañas
  de terminal con radio 8 px y la activa en `--sel`. Login y carga: centrados, logo, título y
  un botón.

- [ ] **Step 2: Correr todo** → `npx vitest run && npx tsc -b && npm run lint` PASS; ajustar
  solo tests que dependan de clases que cambiaron, nunca de roles o nombres.

- [ ] **Step 3: Rebuild, relanzar, recorrer cada vista a ojo** (oscuro y claro) y commit

```bash
git add frontend/src
git commit -m "feat(frontend): Overview, Team, Reviews, Database, Settings, Start y login con el estilo nuevo (R5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 9: Docs, verificación completa y relanzar

**Files:**
- Modify: `docs/ROADMAP.md`, `docs/PENDIENTES.md`

- [ ] **Step 1: `docs/ROADMAP.md`**: fila nueva "R5 · Rediseño macOS" `✅ Hecha` con
  `r5-rediseno-macos, ver docs/superpowers/specs/2026-10-20-r5-rediseno-macos-design.md`; y
  corregir las filas desactualizadas (9, 10 y R2/R4 ya están hechas).

- [ ] **Step 2: `docs/PENDIENTES.md`**: sumar los menores que deje la revisión final, si hay.

- [ ] **Step 3: Verificación completa**

```bash
cd frontend && npx vitest run && npx tsc -b && npm run lint && cd ..
cd desktop && go test ./... && cd ..
cd server && go test ./... && cd ..
```

Expected: todo PASS.

- [ ] **Step 4: Rebuild y relanzar el desktop** (`desktop/scripts/build-frontend.sh`, server con
  Postgres, `cd desktop && go run ./cmd/teamup`) y recorrer: Home sin proyecto (Start + perfil),
  abrir un proyecto (Desk vacío), Tasks (filtros, etiquetas, Recent, agrupado), una tarea,
  Reviews, Team, Database, Settings → Appearance en System/Dark/Light.

- [ ] **Step 5: Commit**

```bash
git add docs/ROADMAP.md docs/PENDIENTES.md
git commit -m "docs: R5 en ROADMAP y PENDIENTES (R5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

Después: revisión final de la rama con un subagente nuevo y, cuando el usuario lo pida,
`superpowers:finishing-a-development-branch` (merge a `main` y push, sin PR).

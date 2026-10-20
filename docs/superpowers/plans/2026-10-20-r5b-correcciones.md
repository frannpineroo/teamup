# R5b · Correcciones del rediseño macOS — Plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: superpowers:executing-plans. Los pasos usan checkbox
> (`- [ ]`). Este plan corrige lo que dejó el R5 en la rama `r5-rediseno-macos`; se trabaja
> en la misma rama.

**Objetivo:** que la app se vea como las maquetas aprobadas y no como una capa de estilos
encima de la app vieja: una sola hoja de estilos coherente, sidebars redimensionables que no
desbordan, un solo control por acción, Tasks como tablero de tarjetas con filtros diseñados,
y el Desk vacío sin parecer un chat con una IA.

**Por qué existe este plan:** el usuario probó el R5 y lo encontró feo. La revisión del código
y de cada vista (capturas en oscuro y claro) encontró la causa de fondo y una lista de
defectos concretos, abajo. Leé la spec y mirá las maquetas antes de empezar:
`docs/superpowers/specs/2026-10-20-r5-rediseno-macos-design.md`,
`docs/superpowers/specs/2026-10-20-r5-rediseno-macos/tasks.html` y `desk-vacio.html`.

**Stack:** React 19 + TypeScript, Vitest + Testing Library, oxlint. Desde `frontend/`:
`npx vitest run`, `npx tsc -b`, `npm run lint`.

**Spec:** `docs/superpowers/specs/2026-10-20-r5-rediseno-macos-design.md` (sigue vigente,
salvo lo que este plan cambia a pedido del usuario: Tasks deja la lista y queda solo el
tablero; el Desk vacío cambia de texto).

## Lo que encontró la revisión

**Causa de fondo.** El R5 agregó ~215 líneas al final de `frontend/src/index.css` que pisan
reglas viejas en vez de reemplazarlas. Hoy conviven, por ejemplo, tres `.rail {`, seis
`.button {`, dos `.sidebar {`, dos `.row {`, dos `:root` (`--rail: 44px` arriba y `--rail: 56px`
abajo; `--sidebar` 240 y 268), y las reglas viejas siguen ganando donde la capa nueva no llega:
encabezados de sección en mayúsculas de 11 px, filas del sidebar de 28 px con
`side-row-meta` que no encoge, `<b>` en negrita en todas las filas, selects nativos. Además
hay colores fijos (`#ececec`/`#111` del botón destacado) que en el tema claro dejan el botón
principal gris claro sobre blanco, y `--label-*` sin variante clara.

**Tests rojos que dejó el R5.** `npx vitest run` → 13 fallas: `src/contrast.test.ts` (12, los
tokens ahora son `var(...)` y `--text-3: #6e6e6e` no llega a AA sobre `#1b1b1b`) y
`src/shared/components/buttons.test.ts` (1, `TaskFilters.tsx` usa clases de botón viejas).

**Lo que marcó el usuario** (textual en espíritu):
1. Desk vacío: la pregunta "What are we working on in …?" suena a que hay una IA
   contestando; no la hay, solo hay opciones para elegir.
2. Sidebar: más ancho que antes, las ramas recientes muestran el nombre completo y el autor
   y se cortan; el sidebar no se puede agrandar ni achicar.
3. Dos botones para el mismo sidebar: el de la barra de título y otro dentro del sidebar.
4. Panel derecho: "Files" y "Git" gigantes; "Refresh" y "Relink folder" feos → sacarlos; Files
   y Git más chicos, pueden ser íconos.
5. Tasks: List/Board y New task grandes, desalineados con el título; Status, Anyone y Sort sin
   diseño. Sacar List/Board: las tareas se ven como tablero de columnas con tarjetas, tipo
   Trello.

**Lo que encontró la revisión además:**
- Sidebar: secciones "Terminals" y "Working now" vacías ocupan lugar sin decir nada; las filas
  desbordan el ancho del sidebar (la píldora de la rama actual pasa el borde).
- Panel Files: el árbol muestra una fila raíz vacía (`▾` sin nombre) arriba de `src`.
- Panel Git: el nombre de la rama ocupa dos líneas centradas; "Pull requests" es un `h2`
  gigante; los checkboxes son los nativos azules.
- Tablero: la columna "Completed" queda fuera de la pantalla sin indicio; las tarjetas tienen
  casi el mismo fondo que la página (no se ven como tarjetas); "+" y "•••" son texto, no
  íconos; la columna Review muestra un "•" suelto.
- Detalle de tarea: el título editable es chico (≈19 px); "Work on this" cae solo en una
  segunda línea; inputs de rama, fecha y checklist nativos y cuadrados; el textarea muestra
  el tirador de resize.
- Menú de perfil: ítems centrados y un anillo de foco blanco grueso; Account dice "Log out" y
  el menú "Sign out".
- Home: la barra de título tiene el botón de sidebar y abre Settings con él (no hay sidebar en
  Home).
- Team: con tu propio usuario seleccionado la vista queda vacía.
- Overview: "main" suelto a la derecha del subtítulo.
- Código: varios componentes nuevos (`DeskEmpty`, `ProfileMenu`, `Home`, `Sidebar`) tienen
  JSX en líneas larguísimas, distinto del resto del repo.

## Restricciones globales

- Server, bridge, Go, `shared/api.md` y `shared/entities.md` no cambian.
- Sin dependencias nuevas.
- Componentes en `frontend/src/shared/components/`; las vistas solo componen.
- Textos de UI en inglés; comentarios en inglés; docs en español.
- **Una sola definición por regla en `index.css`.** Nada de capas de override al final: cada
  regla del R5 reemplaza a la vieja en su lugar. Los tokens viven solo en `:root` (oscuro) y
  `[data-theme="light"]`. Ningún color literal fuera de esos dos bloques, salvo `#fff`/`#000`
  en sombras.
- Formato del código como el resto del repo: JSX en varias líneas, un atributo largo por
  línea cuando no entra en ~110 columnas, igual que `TaskDetail.tsx` o `GitPanel.tsx`.
- Pesos: 400 en filas y texto; 500 en la fila seleccionada y en encabezados de tarjeta; 600
  solo en títulos de vista (`h1`) y nombre del proyecto. Nada de `<b>` para dar peso a filas.
- Encabezados de sección del sidebar: 13 px, gris (`--text-3`), sin mayúsculas, sin
  `letter-spacing`, como en `tasks.html`.
- Textos exactos nuevos: "Open a terminal", "Start an agent CLI or a shell in this project.",
  "Files", "Git" (como `aria-label` y tooltip de los íconos), "Search", "Assignee", "Sort",
  "Anyone", "Sign out", "This is you.".
- Una tarea = un commit, mensaje en español terminado en `(R5b)`, con
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Al final de cada tarea**: `desktop/scripts/build-frontend.sh`, relanzar el desktop y mirar
  la vista que tocaste en tema oscuro y claro, con la ventana a 1280×800 y a 1024×700. Si algo
  se corta, se superpone o desborda, la tarea no está terminada.

## Foco de revisión

1. Ancho de sidebar guardado fuera de rango (o basura en `localStorage`): se usa el valor por
   defecto (test en Tarea 2).
2. Ventana chica (1024 px) con los dos sidebars abiertos y anchos: el contenido central nunca
   baja de 420 px; los sidebars ceden primero (test en Tarea 2).
3. Nombre de rama de 60 caracteres: una línea, con elipsis, sin empujar nada (test en Tarea 3).
4. Consulta de tareas guardada por el R5 (con `layout`, `group`, `status`): carga sin romper e
   ignora esas claves (test en Tarea 5).
5. Tema claro: el botón destacado y las etiquetas cumplen contraste AA (test en Tarea 1).

---

### Tarea 1: Hoja de estilos única, tokens por tema y tests en verde

**Files:**
- Modify: `frontend/src/index.css`, `frontend/src/contrast.test.ts`,
  `frontend/src/shared/components/TaskFilters.tsx` (solo lo que pide `buttons.test.ts`)
- Create: `frontend/src/css.test.ts`

**Interfaces:**
- Produces (tokens en `:root` y `[data-theme="light"]`): `--bg`, `--bg-side`, `--bg-rail`,
  `--surface` (tarjetas y cajas elevadas), `--hover`, `--sel`, `--line`, `--line-2`, `--text`,
  `--text-2`, `--text-3`, `--amber`, `--blue`, `--green`, `--danger`, `--primary-bg`,
  `--primary-fg`, `--primary-hover`, `--label-<color>` (los 8), `--font`, `--mono`,
  `--radius`, `--row`, `--rail-w`, `--sidebar-w`, `--panel-w`. Desaparecen `--bg-1`,
  `--bg-2`, `--bg-3`, `--accent`, `--accent-2`, `--live`, `--rail`, `--sidebar`, `--context`
  (cada uso pasa al token nuevo que corresponde).
- Valores oscuros: los de la spec, con `--text-3: #8b8b8b` (AA sobre `--bg`, `--bg-side`,
  `--hover`) y `--surface: #232323`. `--primary-bg: #ececec`, `--primary-fg: #111`. Claros:
  `--surface: #ffffff` con `--bg: #f7f7f8` en el contenido para que las tarjetas se vean,
  `--primary-bg: #1d1d1f`, `--primary-fg: #fff`, etiquetas oscurecidas para AA sobre blanco.

- [ ] **Step 1: Tests**
  - `contrast.test.ts` reescrito sobre la paleta nueva, para cada tema (leer el bloque `:root`
    y el `[data-theme="light"]`): `--text-2` y `--text-3` ≥ 4.5 sobre `--bg`, `--bg-side`,
    `--surface`, `--hover`; `--primary-fg` sobre `--primary-bg` ≥ 4.5; cada `--label-*` ≥ 4.5
    sobre `--surface` y `--bg-side`. Sale el describe "R1 palette".
  - `css.test.ts`: fuera de `@media` y de los dos bloques de tema, ningún selector de nivel
    superior aparece en dos bloques (normalizar espacios; dividir listas `a, b`); ningún
    color hex fuera de los bloques de tema salvo en `box-shadow`; no queda ningún `var(--bg-1|bg-2|bg-3|accent|live|rail|sidebar|context)`.
  - Run: `npx vitest run src/contrast.test.ts src/css.test.ts` → FAIL.
- [ ] **Step 2: Consolidar `index.css`**: llevar cada regla de la capa final del R5 al lugar de
  la regla vieja que reemplaza, borrar la capa, renombrar tokens, sacar colores literales.
  Secciones del sidebar según **Restricciones** (13 px, sin mayúsculas). Pesos según
  **Restricciones**. `.button.primary` usa `--primary-*`.
- [ ] **Step 3**: `npx vitest run && npx tsc -b && npm run lint` → PASS (incluye
  `buttons.test.ts`).
- [ ] **Step 4: Rebuild, mirar todas las vistas en ambos temas** (nada debe verse distinto
  salvo los arreglos de peso, secciones y contraste) y commit
  `fix(frontend): una sola hoja de estilos, tokens por tema y contraste AA (R5b)`.

---

### Tarea 2: Sidebars redimensionables y un solo toggle por sidebar

**Files:**
- Create: `frontend/src/lib/paneSizes.ts`, `frontend/src/lib/paneSizes.test.ts`,
  `frontend/src/shared/components/ResizeHandle.tsx`, `ResizeHandle.test.tsx`
- Modify: `frontend/src/App.tsx`, `frontend/src/shared/components/Sidebar.tsx` (sale el botón
  "Collapse sidebar"), `TitleBar.tsx`, `frontend/src/views/Home.tsx` (barra de título sin
  toggles), `frontend/src/index.css`, `frontend/src/layout.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  // lib/paneSizes.ts — per device; out-of-range or garbage falls back to the default.
  export type Pane = 'sidebar' | 'panel'
  export const PANE_LIMITS: Record<Pane, { min: number; max: number; initial: number }>
  // sidebar: { min: 200, max: 420, initial: 248 }, panel: { min: 260, max: 560, initial: 320 }
  export function loadPaneWidth(pane: Pane): number      // localStorage 'teamup.pane.<pane>'
  export function savePaneWidth(pane: Pane, px: number): void
  /** Widths that fit: the center keeps at least 420px; the panel gives way first, then the sidebar, never below min. */
  export function fitPanes(window: number, rail: number, sidebar: number | null, panel: number | null): { sidebar: number | null; panel: number | null }
  // ResizeHandle.tsx — role="separator", aria-orientation="vertical", aria-valuenow/min/max,
  // drag with the pointer, ←/→ by 16px, double-click resets to `initial`.
  export function ResizeHandle(props: { pane: Pane; side: 'left' | 'right'; width: number; onWidth(px: number): void; label: string }): JSX.Element
  ```

- [ ] **Step 1: Tests**
  - `paneSizes.test.ts`: sin valor → `initial`; `'abc'`, `90`, `9000` → `initial`; `300` →
    `300`; `fitPanes(1024, 56, 400, 500)` deja el centro ≥ 420 bajando primero el panel hasta
    260 y después el sidebar hasta 200; con `null` (cerrado) no reserva lugar.
  - `ResizeHandle.test.tsx`: `ArrowRight` suma 16 y llama `onWidth`; no pasa de `max`;
    doble clic → `initial`; tiene `role="separator"` con el `aria-label` dado.
  - `layout.test.tsx`: el sidebar no tiene botón "Collapse sidebar"; la barra de título tiene un
    solo "Toggle sidebar" y un solo "Toggle panel"; en Home la barra de título no tiene
    botones; el ancho del sidebar sale de `loadPaneWidth('sidebar')` (estilo de la grilla).
  - Run → FAIL.
- [ ] **Step 2: Implementar.** `App.tsx` arma `grid-template-columns` con los anchos de
  `fitPanes` (recalcula en `resize` de la ventana); un `ResizeHandle` en el borde derecho del
  sidebar y otro en el borde izquierdo del panel (área de 6 px, cursor `col-resize`, línea
  visible solo en hover/drag). `.sidebar` y `.right-panel` con `overflow-x: hidden` y sus
  filas con `min-width: 0`. Home: `TitleBar` sin props de toggle (agregar esa variante).
- [ ] **Step 3**: tests en verde; rebuild; arrastrar los dos bordes, cerrar y abrir la app (el
  ancho se recuerda), achicar la ventana a 1024. Commit
  `feat(frontend): sidebars redimensionables y un solo toggle por sidebar (R5b)`.

---

### Tarea 3: Sidebar de Desk y panel derecho

**Files:**
- Modify: `frontend/src/shared/components/Sidebar.tsx`, `RecentBranches.tsx`,
  `RecentBranches.test.tsx`, `RightPanel.tsx`, `RightPanel.test.tsx`, `FileTree.tsx`,
  `GitPanel.tsx`, `ui.tsx` (ícono `files`), `frontend/src/index.css`

**Interfaces:**
- Consumes: `icons.branch`, `.section-head`, `.row`.
- Produces: `icons.files` (nuevo en `ui.tsx`, carpeta de línea, 24 px, trazo 1.6).

- [ ] **Step 1: Tests**
  - `RecentBranches.test.tsx`: cada rama es una fila de una línea con el nombre y, a la
    derecha, el tiempo relativo corto ("2h", "3d"); el autor y la fecha completa están en el
    `title` de la fila, no en el texto; la rama actual tiene `aria-current` y un ícono de check,
    no la píldora de fondo.
  - Sidebar de Desk: sin terminales abiertas no hay sección "Terminals"; sin nadie trabajando
    no hay "Working now".
  - `RightPanel.test.tsx`: el `tablist` tiene dos `tab` de solo ícono con `aria-label` "Files"
    y "Git"; no hay botones "Refresh" ni "Relink folder"; el árbol no muestra una fila raíz
    sin nombre (la raíz se omite y se listan sus hijos).
  - `GitPanel.test.tsx`: el encabezado de PRs es un `.section-head` ("Pull requests" + contador),
    no un `h2` de título.
  - Run → FAIL.
- [ ] **Step 2: Implementar.** Sidebar de Desk: secciones vacías ocultas; `RecentBranches` con
  `.row` de una línea (`text-overflow: ellipsis`) y el tiempo con `lib/names.relativeTime`
  (ya da "2h", "3d"). Panel: tabs de 28 px de
  alto con íconos de 18 px y tooltip; sin Refresh (el árbol ya se recarga al ganar foco la
  ventana y tras cada acción de git) ni Relink (vive en Settings → General → "Change folder…").
  Git: rama en una línea a la izquierda con elipsis y `↑N ↓N` a la derecha; checkboxes con
  `accent-color: var(--blue)` y 14 px; filas de cambios y de PR con `.row` de 32 px.
- [ ] **Step 3**: verde; rebuild; mirar Desk con una rama de 60 caracteres, panel Files y Git
  en ambos temas. Commit `fix(frontend): sidebar de Desk y panel derecho compactos (R5b)`.

---

### Tarea 4: Desk vacío sin pregunta

**Files:**
- Modify: `frontend/src/shared/components/DeskEmpty.tsx`, `DeskEmpty.test.tsx`,
  `frontend/src/index.css`

- [ ] **Step 1: Tests** (`DeskEmpty.test.tsx`): el heading es "Open a terminal" con el
  subtítulo "Start an agent CLI or a shell in this project."; no existe ningún texto que
  termine en "?"; los botones de CLI siguen como hoy (primera instalada `primary`, "Shell"
  neutro); en "Pick up a task" el botón "Work on this" de cada fila no está visible hasta hover
  o foco en la fila (`.row:hover`/`:focus-within`; el test comprueba la clase
  `row-action` en el botón y que la fila es enfocable).
  Run → FAIL.
- [ ] **Step 2: Implementar** con el formato de código del repo (JSX multilínea). Heading
  24 px semibold, subtítulo 15 px `--text-2`, botones debajo, "Pick up a task" con
  `.section-head`.
- [ ] **Step 3**: verde; rebuild; mirar. Commit
  `fix(frontend): Desk vacío con opciones en vez de pregunta (R5b)`.

---

### Tarea 5: Tasks como tablero de tarjetas y filtros con diseño

**Files:**
- Create: `frontend/src/shared/components/MenuButton.tsx`, `MenuButton.test.tsx`
- Modify: `frontend/src/lib/taskQuery.ts`, `taskQuery.test.ts`, `frontend/src/views/Tasks.tsx`,
  `TaskFilters.tsx`, `TaskBoard.tsx`, `TaskCard.tsx`, `TaskNav.tsx`, `ui.tsx` (ícono `more`:
  tres puntos de línea), sus tests,
  `frontend/src/index.css`
- Delete: `frontend/src/shared/components/TaskGroups.tsx` y su test

**Interfaces:**
- Produces:
  ```ts
  // MenuButton.tsx — a pill that opens a menu of options; replaces native <select>.
  export function MenuButton<T extends string>(props: {
    label: string                 // accessible name: "Assignee", "Sort", "Label"
    value: T | T[]                // T[] = multi-select (labels)
    options: { id: T; label: string; hint?: ReactNode }[]
    onChange(next: T | T[]): void
    display: string               // text on the pill: "Anyone", "Sort: Updated", "Label · 2"
  }): JSX.Element
  // lib/taskQuery.ts — TaskQuery pierde layout, group y status:
  export type TaskQuery = { search: string; labelIds: string[]; assignee: AssigneeFilter; sort: TaskSort; due: TaskDue }
  ```
  `MenuButton`: botón `.pill-chip` de 30 px con chevron; menú en `body` (como `CliMenu`) con
  `role="menu"`, ítems `menuitemradio`/`menuitemcheckbox` con check a la izquierda, ↑/↓ y
  Enter, Escape cierra y devuelve el foco.

- [ ] **Step 1: Tests**
  - `taskQuery.test.ts`: `loadTaskQuery` con un valor guardado del R5 que trae `layout`,
    `group` y `status` → carga el resto y esas claves no aparecen; `queryTasks` ya no filtra
    por estado; `savedFilterOf`/`applySavedFilter` siguen igual.
  - `MenuButton.test.tsx`: abre con clic y con Enter; marca la opción actual con
    `aria-checked`; elegir llama `onChange` y cierra; en multi-select alterna y queda abierto;
    Escape cierra y el foco vuelve al botón.
  - Tasks: no existe `tablist` "Task layout" ni "Group"; no existe el filtro "Status"; el
    encabezado tiene `h1` "Tasks" y el botón "New task" en la misma fila; "Search", "Label",
    "Assignee" y "Sort" son `MenuButton`/input con el mismo alto; siempre se ve el tablero
    con las cuatro columnas (`region` Backlog, In progress, Review, Completed).
  - `TaskCard`: la tarjeta tiene clase `task-card` con fondo `--surface`; el botón de acciones
    usa `icons.more` y solo se ve en hover/foco; el "+" de columna usa `icons.plus`.
  - Run → FAIL.
- [ ] **Step 2: Implementar.** Tablero: columnas `grid-template-columns: repeat(4, minmax(240px, 1fr))`
  con scroll horizontal propio del tablero si no entran (barra visible), encabezado de columna
  con `.state-icon`, nombre, contador y "+"; tarjetas `--surface`, radio 10, padding 12,
  borde `--line` que pasa a `--line-2` en hover, título 15 px peso 500 arriba, debajo una
  línea de meta (`#N`, etiquetas como punto + texto, fecha, prioridad como ícono, avatar a la
  derecha). Filtros en una fila: búsqueda con `icons.search` dentro de un campo redondeado de
  30 px, y los tres `MenuButton`. `TaskNav` sigue igual. Borrar `TaskGroups`.
- [ ] **Step 3**: verde; rebuild; mirar Tasks a 1280 y a 1024 (la columna Completed se alcanza
  con scroll horizontal visible), ambos temas, arrastrar una tarjeta. Commit
  `feat(frontend): Tasks como tablero de tarjetas con filtros en menú (R5b)`.

---

### Tarea 6: Detalle de tarea, menú de perfil, Home, Team y Overview

**Files:**
- Modify: `frontend/src/views/TaskDetail.tsx`, `TaskDetail.test.tsx`,
  `frontend/src/shared/components/ProfileMenu.tsx`, `ProfileMenu.test.tsx`,
  `settings/Account.tsx`, `frontend/src/views/Home.tsx`, `TeamList.tsx`, `MemberSession.tsx`,
  `frontend/src/views/Overview.tsx`, `frontend/src/index.css`

- [ ] **Step 1: Tests**
  - Detalle: el `textbox` "Task title" tiene la clase `task-title-input` (24 px semibold en CSS);
    el textarea de descripción no es redimensionable a mano (`resize: none`, crece con el
    contenido); "Work on this" está en la misma fila que el estado (`.task-head-actions`).
  - Perfil: los `menuitem` están alineados a la izquierda (clase `menu-item`); Account usa el
    texto "Sign out", igual que el menú.
  - Team: tu fila en People dice "<nombre> (you)"; al abrirte se ve "This is you." en vez de
    una vista vacía.
  - Run → FAIL.
- [ ] **Step 2: Implementar.** Detalle: estados como `.segmented` compacto; rama, fecha y
  prioridad como `.pill-chip` (la fecha abre el selector nativo pero se muestra como píldora);
  checklist "Add item" como fila con `icons.plus` y campo sin borde; textarea auto-alto. Menú
  de perfil y todos los menús (`.menu-pop`, `cli-menu`, `branch-menu`) con ítems `.menu-item`
  de 32 px alineados a la izquierda y `:focus-visible` con un contorno de 2 px `--blue`
  (nunca blanco grueso). Home: la barra de título sin toggles (Tarea 2) y un solo botón
  destacado ("Open folder…") de ancho natural, no de toda la columna. Overview: la rama
  (`main`) pasa al subtítulo ("0 online · 3 in motion · main").
- [ ] **Step 3**: verde; rebuild; mirar cada vista en ambos temas. Commit
  `fix(frontend): detalle de tarea, menús, Home, Team y Overview pulidos (R5b)`.

---

### Tarea 7: Recorrido final y docs

**Files:**
- Modify: `docs/PENDIENTES.md` (menores que queden), `docs/ROADMAP.md` (nota de R5b en la fila
  del R5)

- [ ] **Step 1**: `npx vitest run && npx tsc -b && npm run lint` (frontend),
  `go test ./...` (desktop) → PASS, cero fallas.
- [ ] **Step 2**: rebuild, relanzar y recorrer, en oscuro y en claro, a 1280×800 y 1024×700:
  Home, Desk vacío y con terminal, Tasks (tablero, filtros, detalle), Reviews, Team, Overview,
  Database, Settings, menú de perfil, panel Files y Git, sidebars arrastrados al mínimo y al
  máximo. Anotar en el commit cualquier cosa que no se pudo arreglar.
- [ ] **Step 3**: commit `docs: R5b en ROADMAP y PENDIENTES (R5b)`.

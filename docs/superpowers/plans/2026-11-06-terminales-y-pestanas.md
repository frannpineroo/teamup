# Terminales y pestañas — plan de implementación

> **Para quien ejecuta:** SUB-SKILL REQUERIDA: superpowers:subagent-driven-development (recomendada) o superpowers:executing-plans, tarea por tarea. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** cada worktree tiene su propia barra de pestañas con sus agentes, las pestañas se dividen en paneles, se mueven y se titulan solas, y todo lo diario se hace con el teclado (Shift+Enter, ⌘T/W/D/E/P, ⌘1…9).

**Arquitectura:** el store `store/terminal.ts` deja de ser una lista plana: guarda las **sesiones** (`tabs`, una por terminal, igual que hoy, así presencia y alertas no cambian) y, aparte, las **pestañas** (`layouts`), cada una con su worktree y un árbol binario de paneles cuyas hojas son sesiones. El **worktree seleccionado** (`selected`) es estado propio y es el contexto de Git. El Desk dibuja todas las pestañas montadas, y dentro de cada una todas sus xterm en una lista plana con posición absoluta calculada del árbol, así dividir o cerrar un panel nunca remonta una xterm. Los atajos son un único listener de `keydown` en captura; el menú nativo de la app deja de tener ⌘W. Go suma la lista de archivos (`git ls-files`) y abrir en VS Code / Cursor.

**Tecnología:** React/TS + xterm.js 5, vitest; Go + git CLI; Wails v3.0.0-beta.17 (menú de aplicación).

**Spec:** `docs/superpowers/specs/2026-11-06-terminales-y-pestanas-design.md`

## Restricciones globales

- Solo `desktop/` y `frontend/`. Sin cambios en `server/` ni en `shared/api.md` / `shared/entities.md` (el spec lo prohíbe; los métodos bound nuevos se documentan en el código y en `AGENTS.md`).
- Componentes solo en `frontend/src/shared/components`. UI mínima estilo R5, sin selects nativos, sin CSS de sobreescritura; `index.css` sin selectores duplicados.
- Textos de UI en inglés: `Other terminals`, `New terminal`, `Split right`, `Split down`, `Close pane`, `Search tasks, tabs, worktrees and files`, `Tasks`, `Tabs`, `Worktrees`, `Files`, `Editor`, `Visual Studio Code`, `Cursor`, `No editor found · Choose one in Settings`, `Not installed`.
- Confirmación al cerrar varias con proceso vivo: `2 terminals are still running. Close them anyway?` (una sola: el texto de hoy, `<name> is still running. Close it anyway?`).
- El `Desk` sigue montado siempre; ninguna xterm se desmonta salvo cuando su sesión termina o se cierra.
- Anti-objetivo: ninguna barra, panel, atajo (⌘W, ⌘⇧W, ⌘1…9, ⌘⇧[ ]) ni el buscador muestra o cierra sesiones de otro worktree, salvo el salto explícito de ⌘P. Cada tarea que toca el store lleva un test que lo pruebe.
- Notificaciones de macOS y presencia de equipo: sin cambios de comportamiento (solo cambia qué cuenta como "mirado", ver tarea 4).
- TDD: test que falla, implementación, verde. Un commit local por tarea, con la línea `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Los tests existentes se actualizan, no se borran.

## Decisiones del builder

1. **Shift+Enter envía `\n` (LF, Ctrl+J).** La documentación de Claude Code (`interactive-mode`) lista `Ctrl+J` como salto de línea "en cualquier terminal sin configuración"; en Codex `Ctrl+J` es el único salto confiable (Shift+Enter y Alt+Enter dependen del protocolo de teclado kitty, que xterm.js no negocia, y tuvieron regresiones). ESC+CR exige "Option as Meta" en Claude Code y CSI-u (`\x1b[13;2u`) solo lo entienden si el programa activó el protocolo kitty. En una shell, LF ejecuta la línea, igual que Enter en casi cualquier terminal. Se hace en `attachCustomKeyEventHandler`: en `keydown` con Shift solo + Enter escribe `\n`, y devuelve `false` en `keydown`/`keypress`/`keyup` para que xterm no mande además el CR.
2. **Árbol de paneles binario** en `lib/panes.ts`: `PaneNode = { kind: 'pane'; id } | { kind: 'split'; id; dir: 'row' | 'column'; ratio; a; b }`. Binario porque dividir siempre parte un panel en dos, y cerrar uno deja su hermano en lugar del padre, sin normalizar listas. `ratio` en `[0.15, 0.85]`. Se dibuja con `paneRects(root)` (fracciones x/y/w/h) en una lista plana por pestaña, con `key` = id de sesión: React no remonta una xterm cuando el árbol cambia (con un árbol de `<div>` anidados sí lo haría, y se perdería el scrollback). El borde se arrastra con un `PaneDivider` nuevo y no con `ResizeHandle`, que trabaja en píxeles con los límites de `PANE_LIMITS` del sidebar y el panel; el divisor trabaja en fracción del contenedor.
3. **Archivos:** `git ls-files -z --cached --others --exclude-standard` desde Go sobre el worktree seleccionado (respeta `.gitignore` e incluye los nuevos sin agregar), con tope de **20 000** rutas. **Editor:** `open -a "Visual Studio Code" <worktree> <archivo>` (o `Cursor`). Se usa `open -a` y no los CLI `code` / `cursor` porque una app lanzada desde Finder o launchd no tiene el `PATH` del usuario y esos CLI son opcionales; pasar la carpeta del worktree además del archivo abre la ventana de ese proyecto. "Instalado" es `open -Ra <App>` con salida 0 (Launch Services, sin depender de `/Applications`). La preferencia vive en `localStorage` (`teamup.editor`), como el tema; por defecto, el primero instalado en el orden VS Code, Cursor.
4. **Atajos:** un solo listener de `keydown` en **captura** sobre `window` (`lib/shortcuts.ts`), que corre antes que la textarea de xterm y que cualquier `input`, hace `preventDefault` + `stopPropagation` cuando una acción lo toma; además `TerminalView` devuelve `false` en su `attachCustomKeyEventHandler` para cualquier combinación que `shortcutFor` reconozca, como segundo seguro. Solo ⌘ (`metaKey`), nunca Ctrl: Ctrl+D/W/E/P son de la shell y del agente. Letras por `e.code` (`KeyT`…), dígitos por `Digit1…9`, y `[`/`]` por `e.code` `BracketLeft/Right` o `e.key` `[ { ] }` para que funcione en teclado español. En WKWebView los key equivalents van primero a la página y el menú solo actúa si la página no hizo `preventDefault` (por eso ⌘K anda hoy); el único choque real es el **menú por defecto de Wails**, cuyo `File > Close Window` es ⌘W: dispara `performClose:`, el hook `WindowClosing` y cierra la app. Se reemplaza por un menú propio sin el menú File ni Help (el "Learn More" de Wails navega la ventana a wails.io): App, Edit, View, Window. View conserva ⌘R / zoom como hoy. Ningún otro rol por defecto usa ⌘T/D/E/P/1…9/⇧[ ]/⇧W/⇧D.
5. **Barra:** 40 px de alto (hoy 32), pestañas de 28 px con: punto azul de esperando, `AgentIcon` (monograma de 16 px por CLI: `C` Claude, `X` Codex, `A` Cursor Agent, `G` Gemini, `O` opencode, ícono `terminal` para la shell; sin logos de marca), título y ×. Reordenar con drag and drop HTML5 (`draggable`), con el id arrastrado en un `ref` y no en `dataTransfer`, que jsdom no tiene.
6. **Home:** ⌘E, ⌘⇧D y ⌘P no hacen nada (no hay sidebar, panel derecho ni proyecto); el resto igual que en el Desk.
7. **⌘T con el worktree sin pestañas** solo trae el Desk: el Desk vacío ya muestra el menú de agentes.

## Foco de revisión

1. **Worktree eliminado (o desconocido) con pestañas abiertas:** sus pestañas pasan a `Other terminals`, nunca aparecen en la barra del principal, y ⌘W / ⌘⇧W / ⌘1…9 dentro de `Other terminals` solo tocan esas. Test en tarea 2.
2. **Un programa termina en un panel no activo, o en un worktree en segundo plano:** se va ese panel y su hermano ocupa el lugar; si era el último, se va la pestaña y ese worktree activa la anterior **sin** cambiar el worktree seleccionado ni la vista. Test en tareas 2 y 4.
3. **Salto desde fuera:** clic en una notificación o alerta de una sesión de otro worktree, y ⌘P a una pestaña de otro worktree, cambian el worktree seleccionado, la pestaña y el panel, y por lo tanto el contexto de Git. Test en tareas 2 y 6.
4. **⌘W donde no hay nada que cerrar** (fuera del Desk, con Start de Home al frente, con la paleta o el buscador abiertos, con el foco en un campo de texto): no cierra nada, nunca la ventana. Test en tarea 5 (y tarea 1 para el menú).
5. **Abrir en otro worktree mientras se mira uno** (Work on this desde una tarea con worktree B y A seleccionado; ⌘D en A después): la vista pasa a B; ⌘D abre la shell en el worktree de la pestaña activa y nunca en el último usado. Test en tareas 2 y 4.

---

### Tarea 1: Shift+Enter y capa de atajos

**Archivos:**
- Crear: `frontend/src/lib/shortcuts.ts`, `frontend/src/lib/shortcuts.test.ts`, `desktop/cmd/teamup/menu.go`, `desktop/cmd/teamup/menu_test.go`
- Modificar: `frontend/src/shared/components/TerminalView.tsx`, `frontend/src/App.tsx`, `frontend/src/shared/components/TitleBar.tsx` (títulos `Toggle sidebar ⌘E`, `Toggle panel ⌘⇧D`), `desktop/cmd/teamup/main.go`, `frontend/src/layout.test.tsx`

**Interfaces:**
- Produce:
  - `type Shortcut = { id: 'new-tab' | 'close-pane' | 'close-worktree-tabs' | 'split' | 'toggle-sidebar' | 'toggle-panel' | 'search' | 'prev-tab' | 'next-tab' } | { id: 'go-to-tab'; n: number }`
  - `shortcutFor(e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'code' | 'key'>): Shortcut | null`
  - `useShortcuts(handle: (s: Shortcut) => boolean): void`: listener en captura; si `handle` devuelve `true`, `preventDefault` + `stopPropagation`. Varios componentes pueden registrarse; cada uno toma solo lo suyo.
  - `isShiftEnter(e): boolean` y `NEWLINE = '\n'` (exportados para `TerminalView`).
  - Go: `appMenu() *application.Menu` con los roles `AppMenu, EditMenu, ViewMenu, WindowMenu`, y `menuRoles = []application.Role{...}` para el test.

- [ ] **Paso 1: tests que fallan** en `shortcuts.test.ts`:
  - `maps each shortcut`: `{metaKey, code:'KeyT'}` → `new-tab`; `KeyW` → `close-pane`; `shift+KeyW` → `close-worktree-tabs`; `KeyD` → `split`; `shift+KeyD` → `toggle-panel`; `KeyE` → `toggle-sidebar`; `KeyP` → `search`; `Digit3` → `{id:'go-to-tab', n:3}`; `shift+BracketLeft` → `prev-tab`; `shift` + `key:'}'` con otro `code` → `next-tab`.
  - `ignores Ctrl and Option`: `ctrlKey+KeyD`, `metaKey+altKey+KeyT`, `metaKey+Digit0` y `metaKey+KeyK` dan `null` (⌘K sigue en `workspace.tsx`).
  - `isShiftEnter`: verdadero solo con Shift solo + `Enter`.
  - `useShortcuts`: un `keydown` ⌘E despachado sobre un `<input>` llega al handler y queda `defaultPrevented`; con el handler devolviendo `false` no queda.
- [ ] **Paso 2:** `cd frontend && npx vitest run src/lib/shortcuts.test.ts` falla.
- [ ] **Paso 3:** implementar `lib/shortcuts.ts`. En `TerminalView` el handler pasa a: `if (isShiftEnter(e)) { if (e.type === 'keydown') { client.terminal.write(tab.id, NEWLINE); terminal.typed(tab.id) } return false }; return !(e.ctrlKey && e.key === '\`') && !shortcutFor(e)`.
- [ ] **Paso 4: test de layout que falla** en `layout.test.tsx`: `⌘E toggles the sidebar, also from a text field` y `⌘⇧D toggles the right panel`. En `App.tsx`, `useShortcuts` toma `toggle-sidebar` y `toggle-panel` con los callbacks existentes; implementar.
- [ ] **Paso 5: Go.** `menu_test.go`: `TestAppMenuHasNoCloseWindow` comprueba que `menuRoles` no contiene `FileMenu`, `CloseWindow` ni `HelpMenu` y sí `EditMenu` (copiar/pegar en la terminal). `appMenu()` construye con `menuRoles`; `main.go` llama `app.Menu.Set(appMenu())` después de `application.New`. `cd desktop && go test ./cmd/... ./internal/shell/` en verde.
- [ ] **Paso 6:** `cd frontend && npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): Shift+Enter, capa de atajos y menú sin ⌘W`.

### Tarea 2: worktree seleccionado y una barra por worktree

**Archivos:**
- Modificar: `frontend/src/store/terminal.ts`, `store/terminal.test.ts`, `store/worktrees.ts`, `store/worktrees.test.ts`, `store/alerts.ts`, `store/alerts.test.ts`, `store/workspace.tsx` (efecto del contexto de Git), `store/workspace.test.tsx`, `views/Desk.tsx`, `views/Desk.test.tsx`, `shared/components/{TerminalTabs,Sidebar,WorktreeList,WorktreeList.test,DeskEmpty,DeskEmpty.test,TeamWorktrees,GitErrorBanner,CloseTerminal,WorktreeDialogs,Palette}.tsx`, `views/Overview.test.tsx`, `frontend/src/layout.test.tsx`, `AGENTS.md` (la línea "The worktree of the active terminal tab is the git context" pasa a "The worktree selected in the sidebar is the git context")

**Interfaces:**
- Produce en `store/terminal.ts`:
  - `OTHER_TERMINALS = 'other'` (las rutas siempre empiezan con `/`).
  - `TerminalTab = TerminalInfo & { name: string; named: boolean }` (`named`: nombre dado al abrir o al renombrar).
  - `TabLayout = { id: string; worktree: string; root: PaneNode; focus: string }` (en esta tarea `root` es siempre `{ kind: 'pane', id }`; `PaneNode` vive en `lib/panes.ts`, que esta tarea crea solo con el tipo y `paneIds(node): string[]`). `id` = `tab-<id de la primera sesión>`.
  - `TerminalState` suma `layouts: TabLayout[]`, `known: string[]` (rutas de worktrees), `selected: string`, `activeBy: Record<string, string>` (grupo → id de pestaña). `activeId` queda como la sesión enfocada de la pestaña activa del grupo seleccionado, recalculada en `set()`.
  - Selectores: `groupOf(s, worktree?: string): string` (`''` si `known` está vacío, la ruta si está en `known`, si no `OTHER_TERMINALS`); `groupLayouts(s, group): TabLayout[]`; `activeLayout(s): TabLayout | undefined`; `visiblePanes(s): string[]`; `groupWaiting(group): (s) => boolean`; `activeWorktree(s)` pasa a ser `selected` salvo `OTHER_TERMINALS`, que da `''`.
  - Acciones: `setWorktrees(list: { path: string; main: boolean }[])` (si `selected` ya no está, o es `''` con lista, pasa al principal; `OTHER_TERMINALS` se mantiene mientras tenga pestañas); `selectWorktree(group)`; `select(sessionId)` (selecciona su grupo, su pestaña y su panel: lo usan alertas, notificaciones y Overview); `selectTab(layoutId)`; `closePane(sessionId)` (era `closeTab`); `closeTab(layoutId)`; `exited(sessionId)`. `openTab` mantiene su firma y además selecciona el grupo de la sesión nueva.
  - `store/worktrees.ts`: `set` llama `terminal.setWorktrees`; `currentWorktree()` devuelve `selected` si está en la lista.
  - `useCloseTerminal()` → `{ requestPane(tab: TerminalTab), requestTab(layoutId: string), dialog }`.
  - `<TerminalTabs group onClose start? />` muestra solo `groupLayouts(group)`.

Desk: dibuja todas las pestañas de todos los grupos (montadas), visible solo la activa del grupo seleccionado. Si el grupo seleccionado no tiene pestañas: `DeskEmpty` en un proyecto, `Start` en Home. `DeskEmpty` abre en `currentWorktree()`. Sidebar: la fila del worktree ya no lista terminales ni abre shell; clic = `selectWorktree(path)`, marcada `on` si es la seleccionada, y con `tab-waiting` si `groupWaiting`. El punto de "Agent working" se queda. `Other terminals` es una fila más al final, solo si hay pestañas en ese grupo. Sin clon desaparece la sección "Terminals" (las muestra la barra). `TeamWorktrees` y el `＋` por worktree: seleccionan / abren en ese worktree y llaman `terminal.select` o `openTab` como hoy, pero un worktree sin pestañas solo se selecciona y revela el Desk.

- [ ] **Paso 1: tests del store que fallan** (`terminal.test.ts`; actualizar `starts with no tabs` y los de `closeTab`/`activeWorktree` a la nueva forma):
  - `each worktree keeps its own tabs and active tab`: abrir 2 en A y 1 en B; `groupLayouts(A)` tiene 2, `groupLayouts(B)` 1; volver a A muestra la que estaba.
  - `opening in another worktree switches to it` (Foco 5).
  - `closing the last tab of a background worktree keeps the selection` (Foco 2): con B seleccionado, `exited` de la única de A deja `selected === B` y `activeBy[A]` vacío.
  - `a removed worktree's tabs go to Other terminals` (Foco 1): `setWorktrees` sin B; las de B dan `groupOf === OTHER_TERMINALS`, no están en `groupLayouts(main)`, y `selected` pasa al principal.
  - `select(sessionId) jumps to its worktree` (Foco 3); `activeWorktree is the selected worktree, '' for Other terminals and Home`.
  - `with no worktrees everything is one group` (Home y proyecto sin clon).
- [ ] **Paso 2: tests de UI que fallan**:
  - `Desk.test.tsx`: `shows only the selected worktree's tabs`; `a worktree with no tabs shows the empty Desk and opens there`; `keeps every terminal mounted across worktrees` (los `data-testid` de A siguen en el DOM con B seleccionado).
  - `WorktreeList.test.tsx`: reemplazar `click opens the first terminal or a new one` por `click selects the worktree and opens nothing`; `the row shows waiting when any of its terminals waits`; `no terminals are listed under a worktree`; `Other terminals appears only with orphan tabs and selects them`.
  - `alerts.test.ts`: `clicking a waiting alert of another worktree selects that worktree` (Foco 3).
  - `workspace.test.tsx`: renombrar `the active tab decides the git context` a `the selected worktree decides the git context, with or without tabs`.
  - `Overview.test.tsx`: la fila mía sin pestañas selecciona el worktree y no abre shell.
- [ ] **Paso 3:** fallan; implementar.
- [ ] **Paso 4:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): una barra de pestañas por worktree y worktree seleccionado`.

### Tarea 3: barra de pestañas estilo Orca, títulos y reordenar

**Archivos:**
- Crear: `frontend/src/lib/tabTitle.ts`, `lib/tabTitle.test.ts`, `frontend/src/shared/components/AgentIcon.tsx`, `shared/components/TerminalTabs.test.tsx`
- Modificar: `shared/components/{TerminalTabs,TerminalName,NewTerminalButton}.tsx`, `store/terminal.ts` (`moveTab`, `rename` marca `named`), `store/terminal.test.ts`, `views/Desk.tsx` (pasa nombres de worktree y de tareas), `frontend/src/index.css`, `views/Desk.test.tsx`, `views/Home.test.tsx`

**Interfaces:**
- Consume: `groupLayouts`, `TabLayout`, `TerminalTab.named` (tarea 2).
- Produce:
  - `agentName(tab: TerminalTab): string`: `tab.title` sin el prefijo `#N · `, o `Shell`.
  - `tabTitle(tab: TerminalTab, worktreeName?: string, taskTitle?: string): string`: `named` → `name`; si no, `taskTitle` si la sesión tiene tarea; si no `${agentName} · ${worktreeName}`; sin worktree (Home, sin clon), `agentName`.
  - `terminal.moveTab(layoutId: string, toIndex: number)`: índice dentro de su grupo; las pestañas de otros grupos no se mueven.
  - `<AgentIcon cli />`, y `<TerminalTabs group worktreeName? taskTitle?(id) onClose start? />`. `NewTerminalButton` abre el menú en el worktree del grupo (`group` como prop, `OTHER_TERMINALS` y `''` usan el principal).

- [ ] **Paso 1: tests que fallan**:
  - `tabTitle.test.ts`: `Claude Code · login` sin tarea; el título de la tarea con tarea; el renombrado manda sobre los dos; `Codex` en Home; `Shell` para `#12` sin CLI.
  - `terminal.test.ts`: `moveTab reorders within the worktree only` (con pestañas de A y B intercaladas en `layouts`, mover en A no cambia el orden relativo de B).
  - `TerminalTabs.test.tsx`: cada pestaña tiene ícono, título y `Close <título>`; el punto de esperando y `aria-label` `<título>, waiting`; `+` abre el `CliMenu` y abre en el worktree del grupo; `dragging a tab onto another reorders them` con `fireEvent.dragStart/dragOver/drop`; doble clic renombra y el título nuevo queda.
  - Actualizar `Desk.test.tsx` (`marks a waiting tab, and only that one`) y `Home.test.tsx` a los títulos nuevos; el tab Start de Home sigue.
- [ ] **Paso 2:** fallan; implementar. CSS: `.tabs-bar` 40 px, `.tabs-item` 28 px y `max-width: 240px`, `.agent-icon` 16 px; el × se ve en hover y en la activa. Sin duplicar selectores.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): barra de pestañas con ícono, título automático y reordenar`.

### Tarea 4: paneles divididos

**Archivos:**
- Crear: `frontend/src/lib/panes.test.ts`, `frontend/src/shared/components/{TabPanes,PaneDivider}.tsx`, `shared/components/TabPanes.test.tsx`
- Modificar: `frontend/src/lib/panes.ts`, `store/terminal.ts`, `store/terminal.test.ts`, `store/alerts.test.ts`, `shared/components/TerminalView.tsx` (prop `focused`), `shared/components/ui.tsx` (íconos `splitRight`, `splitDown`), `views/Desk.tsx`, `frontend/src/index.css`

**Interfaces:**
- Consume: `TabLayout`, `visiblePanes`, `closePane` (tarea 2), `tabTitle` (tarea 3).
- Produce en `lib/panes.ts` (puras):
  - `splitPane(root, target: string, dir: 'row' | 'column', newId: string, splitId: string): PaneNode` (`row` = lado a lado, ⌘D).
  - `removePane(root, id): PaneNode | null` (el hermano ocupa el lugar del padre).
  - `setSplitRatio(root, splitId, ratio): PaneNode` con tope `[0.15, 0.85]`.
  - `paneRects(root): { id: string; x: number; y: number; w: number; h: number }[]` y `paneDividers(root): { id: string; dir: 'row' | 'column'; x: number; y: number; w: number; h: number; ratio: number }[]` (el rect del split, para pasar el puntero a fracción).
- Produce en el store: `terminal.split(dir, cols = 80, rows = 24): Promise<void>` (shell `''` en el `worktree` de la pestaña activa del grupo seleccionado; un error usa `error` como `openTab`); `terminal.focusPane(sessionId)`; `terminal.setRatio(layoutId, splitId, ratio)`. `closePane` y `exited` usan `removePane`; sin hojas, se va la pestaña. `lookingAt(s, id)` pasa a: `visiblePanes(s).includes(id) && s.deskVisible && windowFocused()`, y `set()` limpia la marca de todos los paneles visibles.
- `<TabPanes layout visible />`: lista plana de `TerminalView` con `style` absoluto en `%` desde `paneRects`, cada una dentro de un `.pane` (`on` si es `focus`) con los botones `Split right`, `Split down` y `Close pane` arriba a la derecha; `onMouseDown` en el panel llama `focusPane`. `<PaneDivider dir ratio onRatio label />`: `role="separator"`, flechas ±0.05, arrastre con pointer capture como `ResizeHandle`.

- [ ] **Paso 1: tests que fallan**:
  - `panes.test.ts`: dividir una hoja en `row` da dos rects de `w: 0.5`; dividir de nuevo el de la derecha en `column` da tres rects que suman área 1; `removePane` del medio deja el hermano con su rect completo; `setSplitRatio` respeta el tope; quitar la última hoja da `null`.
  - `terminal.test.ts`: `split opens a shell in the active tab's worktree` (Foco 5: con la última sesión abierta en B pero A seleccionado, `client.terminal.open` recibe la ruta de A); `closing the last pane closes the tab`; `a pane that exits in the background leaves its sibling` (Foco 2); `a split tab is one tab in the bar`.
  - `alerts.test.ts`: `a visible pane that is not focused raises no alert`; con la pestaña en otra pestaña o el Desk oculto, sí.
  - `TabPanes.test.tsx`: `splitting keeps the first terminal mounted` (el mismo nodo DOM de `terminal-term-1` antes y después de `Split right`); clic en un panel lo enfoca y le pone `on`; `Close pane` con proceso vivo pide la confirmación de siempre; el divisor con flecha derecha sube el `ratio`; el título de la pestaña es el del panel enfocado y el punto de esperando aparece si **cualquier** panel espera.
- [ ] **Paso 2:** fallan; implementar. `TerminalView` enfoca la xterm cuando `visible && focused`.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): paneles divididos con bordes arrastrables`.

### Tarea 5: atajos completos

**Archivos:**
- Modificar: `views/Desk.tsx`, `views/Desk.test.tsx`, `views/Home.tsx`, `views/Home.test.tsx`, `store/terminal.ts`, `store/terminal.test.ts`, `shared/components/{CloseTerminal,TerminalTabs,NewTerminalButton}.tsx`, `frontend/src/layout.test.tsx`

**Interfaces:**
- Consume: `useShortcuts`, `Shortcut` (tarea 1); store de tareas 2–4.
- Produce:
  - `terminal.goToTab(n: number)` (1-based en el grupo seleccionado; sin esa pestaña no hace nada), `terminal.stepTab(delta: 1 | -1)` (circular dentro del grupo), `terminal.closeGroup(group)`, `terminal.requestNewTab()` (suma `newTab` y `reveal`), `terminal.revealDesk()` (suma `reveal`). `TerminalState.newTab: number`.
  - `useCloseTerminal()` suma `requestGroup(group)`: pregunta con `client.terminal.list()` si alguna está `active`, con el texto de varias de las restricciones globales.
  - `NewTerminalButton` abre su menú cuando cambia `newTab` y es el del grupo seleccionado.

Reglas, en un `useShortcuts` del `Desk` (montado en App y Home): con `deskVisible` falso, `new-tab`, `split`, `go-to-tab`, `prev-tab`, `next-tab` llaman `revealDesk()` y actúan; `close-pane` y `close-worktree-tabs` devuelven `true` (se consumen) y no hacen nada. `close-pane` cierra el panel enfocado (con `requestPane`), y si era el único, la pestaña. Todo opera solo sobre `groupLayouts(selected)`. Con la paleta (⌘K) abierta el Desk no actúa: prop nueva `keys = true` en `Desk`, y App pasa `keys={!paletteOpen}` (la tarea 6 suma `finderOpen`); Home no tiene paleta.

- [ ] **Paso 1: tests que fallan** (`Desk.test.tsx` y `layout.test.tsx`, con `fireEvent.keyDown(window, { metaKey: true, code })`):
  - `⌘1…⌘9 jump within the selected worktree only` (anti-objetivo: con 2 pestañas en A y 3 en B, ⌘3 en A no hace nada).
  - `⌘⇧] and ⌘⇧[ cycle the worktree's tabs`.
  - `⌘W closes the focused pane, then the tab`; `⌘W in Other terminals closes only those` (Foco 1).
  - `⌘⇧W closes every tab of the worktree and asks when one is running`; B queda intacto.
  - `⌘D splits side by side with a shell`; `⌘T opens the new-terminal menu in the current worktree`.
  - `outside the Desk ⌘T, ⌘D and ⌘2 bring it up and act` (vista Tasks); `outside the Desk ⌘W and ⌘⇧W do nothing` (Foco 4); `with the palette open ⌘W does nothing` (Foco 4).
  - `Home.test.tsx`: `⌘W with Start in front does nothing`; `⌘E does nothing on Home`.
- [ ] **Paso 2:** fallan; implementar.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): atajos de pestañas, paneles y worktree`.

### Tarea 6: buscador ⌘P y editor

**Archivos:**
- Crear: `desktop/internal/gitsvc/files.go`, `gitsvc/files_test.go`, `desktop/internal/bridge/editors.go`, `bridge/editors_test.go`, `frontend/src/lib/editorPref.ts`, `lib/editorPref.test.ts`, `frontend/src/shared/components/Finder.tsx`, `shared/components/Finder.test.tsx`, `frontend/src/shared/components/settings/Editor.tsx`
- Modificar: `desktop/internal/bridge/{bridge,git,bridge_test}.go`, `desktop/internal/shell/bridgeshim.go`, `frontend/src/client/{types,bridgeClient}.ts`, `client/bridgeClient.test.ts`, `frontend/src/test/fakeClient.ts`, `store/workspace.tsx` (`finderOpen`, acción `set-finder`, `useShortcuts` para `search`), `frontend/src/types.ts` (`SettingsSection` suma `'editor'`), `shared/components/{Overlays,SettingsNav}.tsx`, `views/Settings.tsx`, `views/Settings.test.tsx`, `AGENTS.md` (archivos y editor en la sección Desktop)

**Interfaces:**
- Produce (Go):
  - `(s *Service) ListFiles(ctx) ([]string, bool, error)`: `ls-files -z --cached --others --exclude-standard`, sin duplicados, tope 20 000 y `truncated`.
  - `GitListFiles() (FileListDTO, error)` con `FileListDTO{Files []string; Truncated bool}` (JSON `{files, truncated}`), sobre el worktree seleccionado (`linked`).
  - `EditorDTO{ID, Name string; Installed bool}`; `EditorList() []EditorDTO` (`vscode` → `Visual Studio Code`, `cursor` → `Cursor`, en ese orden); `EditorOpen(editor, path string) error`: `bad_request` con editor desconocido o una ruta que sale del worktree (`filepath.Rel` empieza con `..` o es absoluta), `editor_missing` si no está instalado; si no, `b.OpenWith(app, root, filepath.Join(root, path))`.
  - Campos de `Bridge` para los tests: `AppInstalled func(app string) bool` y `OpenWith func(app string, paths ...string) error`, con valores por defecto `open -Ra` y `open -a`. Los tres métodos van al shim y a `TestMethodSetMatchesBridgeApi`.
- Produce (TS): `client.git.listFiles(): Promise<{ files: string[]; truncated: boolean }>`, `client.editors: { list(): Promise<Editor[]>; open(editor: string, path: string): Promise<void> }` con `type Editor = { id: 'vscode' | 'cursor'; name: string; installed: boolean }`; `loadEditor(): string | null`, `saveEditor(id)`, `pickEditor(pref: string | null, list: Editor[]): Editor | null` (la preferencia si está instalada, si no el primero instalado).
- `<Finder />`: `Dialog` como `Palette`, un `combobox` con grupos `Tasks` (abre el detalle), `Tabs` (todas, con el nombre del worktree; `terminal.select`), `Worktrees` (`selectWorktree` + `revealDesk`), `Files` (del worktree seleccionado, cargados al abrir; `client.editors.open`). Filtro: todas las palabras de la consulta contenidas, sin mayúsculas; hasta 8 por grupo y 50 archivos. Sin editor instalado, `Files` muestra una sola fila `No editor found · Choose one in Settings` que abre Settings en `editor`. Flechas y Enter como la paleta.
- `settings/Editor.tsx`: `fieldset` con radios como `Appearance` (`Visual Studio Code`, `Cursor`; uno no instalado va deshabilitado con `Not installed`).

- [ ] **Paso 1: tests Go que fallan**:
  - `files_test.go`: `TestListFilesRespectsGitignore` (un ignorado no sale, uno nuevo sin agregar sí); `TestListFilesInLinkedWorktree`; `TestListFilesCaps` (con el tope bajado por una variable del paquete).
  - `editors_test.go`: `TestEditorOpenPassesWorktreeAndFile` (con un worktree seleccionado, `OpenWith` recibe `Visual Studio Code`, la ruta del worktree y el archivo absoluto); `TestEditorOpenRejectsEscapes` (`../x`, `/etc/passwd`); `TestEditorOpenNotInstalled`; `TestEditorListOrder`; un archivo con espacios llega entero.
- [ ] **Paso 2:** `cd desktop && go test -race ./internal/gitsvc/ ./internal/bridge/ ./internal/shell/` falla; implementar; verde.
- [ ] **Paso 3: tests TS que fallan**:
  - `editorPref.test.ts`: la preferencia instalada gana; sin preferencia, VS Code antes que Cursor; ninguno da `null`.
  - `bridgeClient.test.ts`: `listFiles`, `editors.list` y `editors.open` llegan a sus métodos.
  - `Finder.test.tsx`: `⌘P opens it, also from a text field`; `groups results by kind`; `a tab of another worktree switches worktree and tab` (Foco 3); `files come from the selected worktree and open in the editor`; `without an editor the files row leads to Settings`; `Enter runs the highlighted result`.
  - `Settings.test.tsx`: `the Editor section saves the choice and disables a missing editor`.
- [ ] **Paso 4:** fallan; implementar. `paletteOpen` y `finderOpen` se excluyen: abrir uno cierra el otro, y App pasa `keys={!paletteOpen && !finderOpen}` al `Desk`.
- [ ] **Paso 5:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): buscador ⌘P y abrir archivos en el editor`.

### Tarea 7: capturas, suites y cierre

**Archivos:**
- Modificar: `frontend/src/index.css` (solo lo que muestren las capturas), `docs/ROADMAP.md` (fila de terminales y pestañas ✅), `docs/PENDIENTES.md` (menores diferidos)

- [ ] **Paso 1: app real.** `desktop/scripts/build-frontend.sh`; server de desarrollo en `:8788` (ver `AGENTS.md`); frenar el desktop si corre (`pgrep -f "go-build.*/teamup$"`) y lanzar `cd desktop && go run ./cmd/teamup` en background. Proyecto con clon y 3 worktrees: en cada uno 2 pestañas de Claude y 1 de Codex, y una pestaña con 3 paneles.
- [ ] **Paso 2: capturas** (`screencapture -x -l <id de ventana>`) en oscuro y claro, con la ventana a 1280×800 y 1024×700: Desk de cada worktree, sidebar con la marca de esperando y `Other terminals`, pestaña dividida con el panel activo, menú "+", buscador ⌘P con los cuatro grupos, Settings › Editor, Home con pestañas y Start. Mirar cada una y revisar la cascada de CSS de lo que se vea mal antes de dar algo por terminado.
- [ ] **Paso 3: prueba manual en la app:** Shift+Enter inserta salto sin enviar en Claude Code y en Codex; ⌘W nunca cierra la ventana (tampoco fuera del Desk); ⌘T/⌘D/⌘1…9 con el foco en la terminal y en un campo de texto; cambiar de worktree no corta lo que corre en el otro (un `sleep 30; echo ok` sigue y la salida está al volver); arrastrar pestañas y bordes; ⌘P abre un archivo en VS Code y en Cursor.
- [ ] **Paso 4: suites completas:** `cd desktop && go test -race ./...`, `cd frontend && npx tsc -b && npx vitest run && npm run lint && npm run build`. `server/` no se toca, no hace falta correrlo.
- [ ] **Paso 5:** commit `feat(terminales): capturas y cierre de vista por worktree, paneles y atajos`, y relanzar el desktop con el frontend nuevo.

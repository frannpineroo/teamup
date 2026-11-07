# Terminales y pestañas — plan de implementación

> **Para quien ejecuta:** SUB-SKILL REQUERIDA: superpowers:subagent-driven-development (recomendada) o superpowers:executing-plans, tarea por tarea. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** cada worktree tiene su propia barra de pestañas con sus agentes, las pestañas se dividen en paneles, se mueven y se titulan solas, y todo lo diario se hace con el teclado (Shift+Enter, ⌘T/W/D/E/P, ⌘1…9).

**Arquitectura:** el store `store/terminal.ts` deja de ser una lista plana: guarda las **sesiones** (`tabs`, una por terminal, igual que hoy, así presencia y alertas no cambian) y, aparte, las **pestañas** (`layouts`), cada una con su worktree y un árbol binario de paneles cuyas hojas son sesiones. El **worktree seleccionado** (`selected`) es estado propio y es el contexto de Git. El Desk dibuja todas las sesiones montadas, en orden de creación y en un `.terminal-body` que siempre existe; la barra es lo único que se reordena. Dentro de una pestaña las xterm se posicionan en absoluto desde el árbol, así dividir o cerrar un panel nunca remonta una xterm. Los atajos son un único listener de `keydown` en captura; el menú nativo de la app deja de tener ⌘W. Go suma la lista de archivos (`git ls-files`) y abrir en VS Code / Cursor.

**Tecnología:** React/TS + xterm.js 5, vitest; Go + git CLI; Wails v3.0.0-beta.17 (menú de aplicación).

**Spec:** `docs/superpowers/specs/2026-11-06-terminales-y-pestanas-design.md`

## Restricciones globales

- Solo `desktop/` y `frontend/`, más **documentación** en `shared/api.md` (spec, c8f8591a): el contexto de Git pasa a ser el worktree seleccionado (tarea 2a, `api.md` ~679-680) y se agregan `git.listFiles` y el puerto `editors` (tarea 6a). Sin cambios en `server/` ni en `shared/entities.md`.
- Componentes solo en `frontend/src/shared/components`. UI mínima estilo R5, sin selects nativos, sin CSS de sobreescritura; `index.css` sin selectores duplicados.
- Textos de UI en inglés: `Other terminals`, `New terminal`, `Split right`, `Split down`, `Close pane`, `Search tasks, tabs, worktrees and files`, `Tasks`, `Tabs`, `Worktrees`, `Files`, `Editor`, `Visual Studio Code`, `Cursor`, `No editor found · Choose one in Settings`, `Not installed`.
- Confirmación al cerrar varias con proceso vivo: `2 terminals are still running. Close them anyway?` (una sola: el texto de hoy, `<name> is still running. Close it anyway?`).
- El `Desk` sigue montado siempre; ninguna xterm se desmonta salvo cuando su sesión termina o se cierra.
- Anti-objetivo: ninguna barra, panel, atajo (⌘W, ⌘⇧W, ⌘1…9, ⌘⇧[ ]) ni el buscador muestra o cierra sesiones de otro worktree, salvo el salto explícito de ⌘P. Cada tarea que toca el store lleva un test que lo pruebe.
- Notificaciones de macOS y presencia de equipo: sin cambios de comportamiento (solo cambia qué cuenta como "mirado", ver tarea 4).
- TDD: test que falla, implementación, verde. Un commit local por tarea, con la línea `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Los tests existentes se actualizan, no se borran.

**[Extras intencionales, fuera de la letra del spec]** El menú Help de Wails se quita (su "Learn More" navega la ventana a wails.io); ⌘⇧[ y ⌘⇧] traen el Desk al frente fuera de él, como ⌘1…9; los tooltips `Toggle sidebar ⌘E` y `Toggle panel ⌘⇧D` en `TitleBar`. El reviewer no los rechaza como extras.

## Decisiones del builder

1. **Shift+Enter envía `\n` (LF, Ctrl+J).** La documentación de Claude Code (`interactive-mode`) lista `Ctrl+J` como salto de línea "en cualquier terminal sin configuración"; en Codex `Ctrl+J` es el único salto confiable (Shift+Enter y Alt+Enter dependen del protocolo de teclado kitty, que xterm.js no negocia, y tuvieron regresiones). ESC+CR exige "Option as Meta" en Claude Code y CSI-u (`\x1b[13;2u`) solo lo entienden si el programa activó el protocolo kitty. En una shell, LF ejecuta la línea, igual que Enter en casi cualquier terminal. Se hace en `attachCustomKeyEventHandler`: en `keydown` con Shift solo + Enter (y `!e.isComposing`) hace `preventDefault`, escribe `\n` y devuelve `false` en `keydown`/`keypress`/`keyup` para que xterm no mande además el CR.
2. **Árbol de paneles binario** en `lib/panes.ts`: `PaneNode = { kind: 'pane'; id } | { kind: 'split'; id; dir: 'row' | 'column'; ratio; a; b }`. Binario porque dividir siempre parte un panel en dos, y cerrar uno deja su hermano en lugar del padre, sin normalizar listas. `ratio` en `[0.15, 0.85]`. Se dibuja con `paneRects(root)` (fracciones x/y/w/h) en una lista plana con `key` = id de sesión y orden de creación: React no remonta una xterm cuando el árbol o el orden de la barra cambian (con `<div>` anidados o una lista reordenada sí lo haría, y se perdería el scrollback). El borde se arrastra con un `PaneDivider` nuevo y no con `ResizeHandle`, que trabaja en píxeles con los límites de `PANE_LIMITS` del sidebar y el panel; el divisor trabaja en fracción del contenedor.
3. **Archivos:** `git ls-files -z --cached --others --exclude-standard` desde Go sobre el worktree seleccionado (respeta `.gitignore` e incluye los nuevos sin agregar), sin las entradas que ya no están en disco (`--cached` lista los borrados sin commitear), con tope de **20 000** rutas. **Editor:** `open -a "Visual Studio Code" <worktree> <archivo>` (o `Cursor`). Se usa `open -a` y no los CLI `code` / `cursor` porque una app lanzada desde Finder o launchd no tiene el `PATH` del usuario y esos CLI son opcionales; pasar la carpeta del worktree además del archivo abre la ventana de ese proyecto. "Instalado" es `open -Ra <App>` con salida 0 (Launch Services, sin depender de `/Applications`). La preferencia vive en `localStorage` (`teamup.editor`), como el tema; por defecto, el primero instalado en el orden VS Code, Cursor.
4. **Atajos:** un solo listener de `keydown` en **captura** sobre `window` (`lib/shortcuts.ts`), que corre antes que la textarea de xterm y que cualquier `input`. Toda combinación reconocida se **consume siempre** (`preventDefault` + `stopPropagation`), la tome una acción o no, también en Home y con la paleta abierta: así nunca suena el beep de AppKit ni actúa el WebView. Las acciones no corren si hay un `[role=dialog]` abierto (paleta, buscador, confirmaciones), salvo `search`, `toggle-sidebar` y `toggle-panel`. Además `TerminalView` devuelve `false` en su `attachCustomKeyEventHandler` para cualquier combinación que `shortcutFor` reconozca, como segundo seguro. Solo ⌘ (`metaKey`), nunca Ctrl: Ctrl+D/W/E/P son de la shell y del agente. Letras por `e.code` (`KeyT`…), dígitos por `Digit1…9`, y `[`/`]` por `e.code` `BracketLeft/Right` o `e.key` `[ { ] }` para que funcione en teclado español. En WKWebView los key equivalents van primero a la página y el menú solo actúa si la página no hizo `preventDefault` (por eso ⌘K anda hoy); el único choque real es el **menú por defecto de Wails**, cuyo `File > Close Window` es ⌘W: dispara `performClose:`, el hook `WindowClosing` y cierra la app. Se reemplaza por un menú propio con App, Edit, View, Window (sin File ni Help). View conserva ⌘R / zoom como hoy. Ningún otro rol por defecto usa ⌘T/D/E/P/1…9/⇧[ ]/⇧W/⇧D.
5. **Barra:** 40 px de alto (hoy 32), pestañas de 28 px con: punto azul de esperando, `AgentIcon` (monograma de 16 px por CLI: `C` Claude, `X` Codex, `A` Cursor Agent, `G` Gemini, `O` opencode, ícono `terminal` para la shell; sin logos de marca), título y ×. `AgentIcon` **reemplaza** a `CliTag` (se borra el componente y su CSS `.cli-tag`). Reordenar con drag and drop HTML5 (`draggable`), con el id arrastrado en un `ref` y no en `dataTransfer`, que jsdom no tiene.
6. **Home:** ⌘E, ⌘⇧D y ⌘P se consumen y no hacen nada (no hay sidebar, panel derecho ni proyecto); el resto igual que en el Desk.
7. **⌘T con el worktree sin pestañas** solo trae el Desk: el Desk vacío ya muestra el menú de agentes. **⌘D sin pestañas** abre una pestaña con una shell en el worktree seleccionado.
8. **Títulos:** `named` es verdadero solo tras renombrar a mano, o si al abrir se pasó un nombre distinto del título de la tarea; Work on this (`workOnTask.ts:57`) pasa `task.title`, que queda `named: false` y el título sigue a la tarea si se renombra.

## Foco de revisión

1. **Worktree eliminado (o desconocido) con pestañas abiertas:** sus pestañas pasan a `Other terminals`, nunca aparecen en la barra del principal, y ⌘W / ⌘⇧W / ⌘1…9 / ⌘⇧[ ] dentro de `Other terminals` solo tocan esas. Test en tareas 2a y 5.
2. **Un programa termina en un panel no activo, o en un worktree en segundo plano:** se va ese panel y su hermano ocupa el lugar; si era el último, se va la pestaña y ese worktree activa la anterior **sin** cambiar el worktree seleccionado ni la vista. Test en tareas 2a y 4.
3. **Salto desde fuera:** clic en una notificación o alerta de una sesión de otro worktree, y ⌘P a una pestaña de otro worktree, cambian el worktree seleccionado, la pestaña y el panel, y por lo tanto el contexto de Git. Un agente que espera en un worktree en segundo plano sigue levantando alerta y notificación de macOS. Test en tareas 2a y 6b.
4. **⌘W donde no hay nada que cerrar** (fuera del Desk, con Start de Home al frente, con la paleta o el buscador abiertos, con el foco en un campo de texto): no cierra nada, nunca la ventana. Test en tareas 1 (menú y campo de texto) y 5.
5. **Abrir en otro worktree mientras se mira uno** (Work on this desde una tarea con worktree B y A seleccionado; ⌘D en A después): la vista pasa a B; ⌘D abre la shell en el worktree de la pestaña activa y nunca en el último usado. Test en tareas 2a y 4.

---

### Tarea 1: Shift+Enter y capa de atajos

**Archivos:**
- Crear: `frontend/src/lib/shortcuts.ts`, `frontend/src/lib/shortcuts.test.ts`, `frontend/src/shared/components/TerminalView.test.tsx`, `desktop/cmd/teamup/menu.go`, `desktop/cmd/teamup/menu_test.go`
- Modificar: `frontend/src/shared/components/TerminalView.tsx`, `frontend/src/App.tsx`, `frontend/src/views/Home.tsx`, `frontend/src/shared/components/TitleBar.tsx` (tooltips, extra intencional), `desktop/cmd/teamup/main.go`, `frontend/src/layout.test.tsx`

**Interfaces:**
- Produce:
  - `type Shortcut = { id: 'new-tab' | 'close-pane' | 'close-worktree-tabs' | 'split' | 'toggle-sidebar' | 'toggle-panel' | 'search' | 'prev-tab' | 'next-tab' } | { id: 'go-to-tab'; n: number }`
  - `shortcutFor(e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'code' | 'key'>): Shortcut | null`
  - `useShortcuts(handle: (s: Shortcut) => void): void`: listener en captura que consume **siempre** lo reconocido y llama `handle`; varios componentes pueden registrarse y cada uno ignora lo que no es suyo. `dialogOpen(): boolean` (`document.querySelector('[role=dialog]') !== null`) para que los handlers se salten.
  - `isShiftEnter(e): boolean` (Shift solo, `Enter`, `!e.isComposing`) y `NEWLINE = '\n'`.
  - Go: `appMenu() *application.Menu` con los roles de `menuRoles = []application.Role{AppMenu, EditMenu, ViewMenu, WindowMenu}`.

- [ ] **Paso 1: tests que fallan** en `shortcuts.test.ts`:
  - `maps each shortcut`: `{metaKey, code:'KeyT'}` → `new-tab`; `KeyW` → `close-pane`; `shift+KeyW` → `close-worktree-tabs`; `KeyD` → `split`; `shift+KeyD` → `toggle-panel`; `KeyE` → `toggle-sidebar`; `KeyP` → `search`; `Digit3` → `{id:'go-to-tab', n:3}`; `shift+BracketLeft` → `prev-tab`; `shift` + `key:'}'` con otro `code` → `next-tab`.
  - `ignores Ctrl and Option`: `ctrlKey+KeyD`, `metaKey+altKey+KeyT`, `metaKey+Digit0` y `metaKey+KeyK` dan `null` (⌘K sigue en `workspace.tsx`).
  - `isShiftEnter`: verdadero solo con Shift solo + `Enter`; falso con `isComposing`.
  - `useShortcuts`: un `keydown` ⌘E sobre un `<input>` llega al handler y queda `defaultPrevented`; un ⌘W sin ningún handler que lo use también queda `defaultPrevented`; ⌘K no.
  - `⌘W with focus in a text field does nothing` (Foco 4): con un handler de prueba que solo cierra si no hay `dialogOpen()` y el Desk está visible, un ⌘W desde un `<input>` fuera del Desk no lo llama a cerrar y queda consumido.
- [ ] **Paso 2:** `cd frontend && npx vitest run src/lib/shortcuts.test.ts` falla.
- [ ] **Paso 3:** implementar `lib/shortcuts.ts`. En `TerminalView` el handler pasa a: con `isShiftEnter(e)`, en `keydown` `e.preventDefault()`, `client.terminal.write(tab.id, NEWLINE)` y `terminal.typed(tab.id)`; devuelve `false` para todos los tipos. Si no, `!(e.ctrlKey && e.key === '\`') && !shortcutFor(e)`.
- [ ] **Paso 4: test de `TerminalView` que falla** (`TerminalView.test.tsx`, con `@xterm/xterm` mockeado para capturar el handler de `attachCustomKeyEventHandler`): Shift+Enter escribe `'\n'` una sola vez (keydown, keypress y keyup) y nunca `'\r'`; ⌘D devuelve `false`. Implementar.
- [ ] **Paso 5: test de layout que falla** en `layout.test.tsx`: `⌘E toggles the sidebar, also from a text field` y `⌘⇧D toggles the right panel`. En `App.tsx`, `useShortcuts` toma `toggle-sidebar` y `toggle-panel` con los callbacks existentes; Home registra `useShortcuts(() => {})` para consumirlos. Implementar.
- [ ] **Paso 6: Go.** `menu_test.go`: `TestAppMenuHasNoCloseWindow` comprueba que `menuRoles` no contiene `FileMenu`, `CloseWindow` ni `HelpMenu` y sí `EditMenu` (copiar/pegar en la terminal). `appMenu()` construye con `menuRoles`; `main.go` llama `app.Menu.Set(appMenu())` después de `application.New`. `cd desktop && go test ./cmd/... ./internal/shell/` en verde.
- [ ] **Paso 7:** `cd frontend && npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): Shift+Enter, capa de atajos y menú sin ⌘W`.

### Tarea 2a: store por worktree y sus consumidores

**Archivos:**
- Crear: `frontend/src/lib/panes.ts` (solo el tipo `PaneNode` y `paneIds(node): string[]`)
- Modificar: `frontend/src/store/terminal.ts`, `store/terminal.test.ts`, `store/worktrees.ts`, `store/worktrees.test.ts`, `store/alerts.ts`, `store/alerts.test.ts`, `store/workspace.tsx` (efecto del contexto de Git), `store/workspace.test.tsx`, `views/TaskDetail.test.tsx` (bloque `the git context`), `shared/components/{CloseTerminal,WorktreeDialogs,GitErrorBanner,Palette,NewTerminalButton}.tsx`, `shared/components/GitPanel.test.tsx` o el test que cubra `GitErrorBanner`, `shared/api.md` (~679-680), `AGENTS.md`

**Interfaces:**
- Produce en `store/terminal.ts`:
  - `OTHER_TERMINALS = 'other'` (las rutas siempre empiezan con `/`).
  - `TerminalTab = TerminalInfo & { name: string; named: boolean }` (decisión 8).
  - `TabLayout = { id: string; worktree: string; root: PaneNode; focus: string }` (en esta tarea `root` es siempre `{ kind: 'pane', id }`). `id` = `tab-<id de la primera sesión>`.
  - `TerminalState` suma `layouts: TabLayout[]`, `known: string[]` (rutas de worktrees), `selected: string`, `activeBy: Record<string, string>` (grupo → id de pestaña). `activeId` queda como la sesión enfocada de la pestaña activa del grupo seleccionado, recalculada en `set()`.
  - Selectores: `groupOf(s, worktree?: string): string` (`''` si `known` está vacío, la ruta si está en `known`, si no `OTHER_TERMINALS`); `groupLayouts(s, group): TabLayout[]`; `activeLayout(s): TabLayout | undefined`; `visiblePanes(s): string[]`; `groupWaiting(group): (s) => boolean`; `activeWorktree(s)` pasa a ser `selected` salvo `OTHER_TERMINALS`, que da `''`.
  - Acciones: `setWorktrees(list: { path: string; main: boolean }[])` (si `selected` ya no está, o es `''` con lista, pasa al principal; `OTHER_TERMINALS` se mantiene mientras tenga pestañas); `selectWorktree(group)`; `revealDesk()` (suma `reveal`: App muestra el Desk y cierra el archivo abierto, Home oculta Start); `select(sessionId)` (selecciona su grupo, su pestaña y su panel; lo usan alertas, notificaciones y Overview); `selectTab(layoutId)`. **`closeTab(sessionId)` se renombra a `closeSession(sessionId)`** y se suma **`closeLayout(layoutId)`** (cierra todas sus sesiones); no queda ningún `closeTab`. `exited(sessionId)`. `openTab` mantiene su firma y además selecciona el grupo de la sesión nueva. `closeAll()` y `resetTerminalStore()` vacían también `layouts`, `activeBy` y `selected`.
  - `store/worktrees.ts`: `set` llama `terminal.setWorktrees`; `currentWorktree()` devuelve `selected` si está en la lista.
  - `useCloseTerminal()` → `{ requestSession(tab: TerminalTab), requestLayout(layoutId: string), dialog }` (era `request`).
- Consumidores que cambian en esta tarea (todo compila y anda igual con una sola pestaña por worktree):
  - `WorktreeDialogs.tsx:229`, al eliminar un worktree: `terminal.getState().layouts.filter((l) => l.worktree === plan.worktree.path)` y `closeLayout` de cada una (antes `tabs.filter(...)` + `closeTab`).
  - `GitErrorBanner`: sin pestañas en el grupo seleccionado, `openTab('', 80, 24, undefined, undefined, currentWorktree())`; si no, `terminal.select(activeLayout(s).focus)` (nunca una sesión de otro worktree).
  - `Palette` y `NewTerminalButton`: siguen con `currentWorktree()`, que ahora es el seleccionado.
  - `alerts.ts` no cambia de lógica: `openTarget` usa `select(sessionId)`.
  - `workspace.tsx`: el efecto del contexto de Git ya usa `useTerminal(activeWorktree)`; solo cambia su comentario ("the selected worktree").
  - `shared/api.md`: "The worktree of the active tab is the git context" → "The worktree selected in the Desk sidebar is the git context: every `git` call reads it, whether it has tabs or not". `AGENTS.md`: igual en la línea de Desktop.

- [ ] **Paso 1: tests del store que fallan** (`terminal.test.ts`; actualizar `starts with no tabs` y los de `closeTab`/`activeWorktree` a la nueva forma y nombres):
  - `each worktree keeps its own tabs and active tab`: abrir 2 en A y 1 en B; `groupLayouts(A)` tiene 2, `groupLayouts(B)` 1; volver a A muestra la que estaba.
  - `opening in another worktree switches to it` (Foco 5).
  - `closing the last tab of a background worktree keeps the selection` (Foco 2): con B seleccionado, `exited` de la única de A deja `selected === B` y `activeBy[A]` vacío.
  - `a removed worktree's tabs go to Other terminals` (Foco 1): `setWorktrees` sin B; las de B dan `groupOf === OTHER_TERMINALS`, no están en `groupLayouts(main)`, y `selected` pasa al principal.
  - `select(sessionId) jumps to its worktree` (Foco 3); `activeWorktree is the selected worktree, '' for Other terminals and Home`.
  - `with no worktrees everything is one group` (Home y proyecto sin clon).
  - `a task tab is not named, a renamed one is`: `openTab(..., task, task.title)` da `named: false`; `rename` da `true`.
  - `closeAll clears tabs, layouts and the selection`.
- [ ] **Paso 2: tests de consumidores que fallan**:
  - `alerts.test.ts`: `clicking a waiting alert of another worktree selects that worktree` (Foco 3); `a waiting agent in a background worktree still raises the alert and the macOS notification` (con la ventana sin foco, `client.notifications.notify` se llama).
  - `workspace.test.tsx`: renombrar `the active tab decides the git context` a `the selected worktree decides the git context, with or without tabs`.
  - `TaskDetail.test.tsx`, bloque `the git context` (4 tests que abren pestañas en `/w/a`, `/w/b`, `/w/c`, `/w/gone`): sembrar `client.worktrees.stored` con esos paths (y el principal) antes de bootear, para que sean worktrees conocidos y el contexto siga a la pestaña abierta; `/w/gone` sigue en la lista y es `select` el que falla, así el test del respaldo al clon prueba lo mismo de antes.
  - `NewTerminalButton.test.tsx` `stays in the worktree of the active tab`: renombrar a `opens in the selected worktree`; con `/w/a` sembrado y seleccionado, igual que hoy.
  - Test de `GitErrorBanner` (en `GitPanel.test.tsx` o uno nuevo `GitErrorBanner.test.tsx`): con A seleccionado sin pestañas y una pestaña en B, `Open terminal` abre en A; con pestañas en A, selecciona la activa de A.
  - `WorktreeDialogs.test.tsx`: eliminar un worktree cierra con `closeLayout` solo sus pestañas.
- [ ] **Paso 3:** fallan; implementar. Actualizar `shared/api.md` y `AGENTS.md`.
- [ ] **Paso 4:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): worktree seleccionado y pestañas por worktree en el store`.

### Tarea 2b: Desk y sidebar por worktree

**Archivos:**
- Modificar: `views/Desk.tsx`, `views/Desk.test.tsx`, `shared/components/{TerminalTabs,Sidebar,Sidebar.test,WorktreeList,WorktreeList.test,DeskEmpty,DeskEmpty.test,TeamWorktrees}.tsx`, `views/Overview.test.tsx`, `frontend/src/layout.test.tsx`, `frontend/src/index.css`

**Interfaces:**
- Consume: todo lo de la tarea 2a, incluido `revealDesk()`.
- Produce: `<TerminalTabs group onClose start? />` muestra solo `groupLayouts(group)`.

Desk: `.terminal-body` se dibuja **siempre**, en la misma posición del árbol, con todas las sesiones de todos los grupos dentro, en orden de creación (`state.tabs`), visible solo la activa del grupo seleccionado. La barra y `DeskEmpty` (proyecto) o `Start` (Home) van al lado, nunca reemplazando a `.terminal-body`: si el grupo seleccionado no tiene pestañas, `.terminal-body` queda `hidden` y se ve el vacío. `DeskEmpty` abre en `currentWorktree()`. Sidebar: la fila del worktree ya no lista terminales ni abre shell; clic = `selectWorktree(path)` + `revealDesk()`, marcada `on` si es la seleccionada, y con `tab-waiting` si `groupWaiting`. El punto de "Agent working" se queda. `Other terminals` es una fila más al final, solo si hay pestañas en ese grupo. Sin clon desaparece la sección "Terminals" (las muestra la barra). `TeamWorktrees`: una fila mía con pestañas llama `terminal.select` como hoy; sin pestañas, `selectWorktree` + `revealDesk()`, sin abrir shell. El `＋` por worktree sigue abriendo una shell ahí.

- [ ] **Paso 1: tests que fallan**:
  - `Desk.test.tsx`: `shows only the selected worktree's tabs`; `a worktree with no tabs shows the empty Desk and opens there`; `keeps every terminal mounted across worktrees` y `selecting a worktree with no tabs keeps A's terminals mounted` (el mismo nodo DOM de `terminal-term-1` antes y después).
  - `WorktreeList.test.tsx`: reemplazar `click opens the first terminal or a new one` por `click selects the worktree and opens nothing`; `the row shows waiting when any of its terminals waits`; `no terminals are listed under a worktree`; `Other terminals appears only with orphan tabs and selects them`.
  - `layout.test.tsx`: `clicking a worktree while a file is open shows its Desk` (con `filePath` puesto, el clic deja `filePath` en `null` y el Desk visible).
  - `Sidebar.test.tsx`: `Desk has a Terminals section and nothing of the other views` pasa a `Desk without a clone lists no terminals and nothing of the other views` (sin región `Terminals`; sí la barra en el Desk).
  - `Overview.test.tsx`: la fila mía sin pestañas selecciona el worktree, muestra el Desk y no abre shell.
- [ ] **Paso 2:** fallan; implementar.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): una barra de pestañas por worktree en el Desk y el sidebar`.

### Tarea 3: barra de pestañas estilo Orca, títulos y reordenar

**Archivos:**
- Crear: `frontend/src/lib/tabTitle.ts`, `lib/tabTitle.test.ts`, `frontend/src/shared/components/AgentIcon.tsx`, `shared/components/TerminalTabs.test.tsx`
- Borrar: `frontend/src/shared/components/CliTag.tsx` (y `.cli-tag` en `index.css`; sus usos pasan a `AgentIcon` o a `agentName`)
- Modificar: `shared/components/{TerminalTabs,TerminalName,NewTerminalButton,NewTerminalButton.test}.tsx`, `store/terminal.ts` (`moveTab`), `store/terminal.test.ts`, `views/Desk.tsx` (pasa nombres de worktree y de tareas), `frontend/src/index.css`, `views/Desk.test.tsx`, `views/Home.test.tsx`

**Interfaces:**
- Consume: `groupLayouts`, `TabLayout`, `TerminalTab.named` (tarea 2a).
- Produce:
  - `agentName(tab: TerminalTab): string`: `tab.title` sin el prefijo `#N · `, o `Shell`.
  - `tabTitle(tab: TerminalTab, worktreeName?: string, taskTitle?: string): string`: `named` → `name`; si no, `taskTitle` si la sesión tiene tarea; si no `${agentName} · ${worktreeName}`; sin worktree (Home, sin clon), `agentName`.
  - `terminal.moveTab(layoutId: string, toIndex: number)`: índice dentro de su grupo; las pestañas de otros grupos no se mueven. Solo cambia el orden de `layouts` (la barra); `.terminal-body` sigue en orden de creación.
  - `<AgentIcon cli />`, y `<TerminalTabs group worktreeName? taskTitle?(id) onClose start? />`. `NewTerminalButton` recibe `group` como prop y abre en ese worktree (`OTHER_TERMINALS` y `''` usan el principal).

- [ ] **Paso 1: tests que fallan**:
  - `tabTitle.test.ts`: `Claude Code · login` sin tarea; el título de la tarea con tarea, y el nuevo si la tarea se renombra; el renombrado manda sobre los dos; `Codex` en Home; `Shell` para `#12` sin CLI.
  - `terminal.test.ts`: `moveTab reorders within the worktree only` (con pestañas de A y B intercaladas en `layouts`, mover en A no cambia el orden relativo de B).
  - `TerminalTabs.test.tsx`: cada pestaña tiene ícono, título y `Close <título>`; el punto de esperando y `aria-label` `<título>, waiting`; `+` abre el `CliMenu` y abre en el worktree del grupo; `dragging a tab onto another reorders them` con `fireEvent.dragStart/dragOver/drop`, y la xterm de la movida es el mismo nodo DOM; doble clic renombra y el título nuevo queda.
  - `NewTerminalButton.test.tsx`: `opens in its group's worktree` con `group="/w/b"` aunque A esté seleccionado.
  - Actualizar `Desk.test.tsx` (`marks a waiting tab, and only that one`) y `Home.test.tsx` a los títulos nuevos; el tab Start de Home sigue.
- [ ] **Paso 2:** fallan; implementar. CSS: `.tabs-bar` 40 px, `.tabs-item` 28 px y `max-width: 240px`, `.agent-icon` 16 px; el × se ve en hover y en la activa. Sin duplicar selectores.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): barra de pestañas con ícono, título automático y reordenar`.

### Tarea 4: paneles divididos

**Archivos:**
- Crear: `frontend/src/lib/panes.test.ts`, `frontend/src/shared/components/{TabPanes,PaneDivider}.tsx`, `shared/components/TabPanes.test.tsx`
- Modificar: `frontend/src/lib/panes.ts`, `store/terminal.ts`, `store/terminal.test.ts`, `store/alerts.test.ts`, `shared/components/TerminalView.tsx` (prop `focused`), `shared/components/ui.tsx` (íconos `splitRight`, `splitDown`), `views/Desk.tsx`, `frontend/src/index.css`

**Interfaces:**
- Consume: `TabLayout`, `visiblePanes`, `closeSession` (tarea 2a), `tabTitle` (tarea 3).
- Produce en `lib/panes.ts` (puras):
  - `splitPane(root, target: string, dir: 'row' | 'column', newId: string, splitId: string): PaneNode` (`row` = lado a lado, ⌘D).
  - `removePane(root, id): PaneNode | null` (el hermano ocupa el lugar del padre).
  - `setSplitRatio(root, splitId, ratio): PaneNode` con tope `[0.15, 0.85]`.
  - `paneRects(root): { id: string; x: number; y: number; w: number; h: number }[]` y `paneDividers(root): { id: string; dir: 'row' | 'column'; x: number; y: number; w: number; h: number; ratio: number }[]` (el rect del split, para pasar el puntero a fracción).
- Produce en el store: `terminal.split(dir, target?: string, cols = 80, rows = 24): Promise<void>`: `target` por defecto es el `focus` de la pestaña activa del grupo seleccionado (los botones de un panel pasan el suyo); abre una shell `''` en el `worktree` de esa pestaña; sin pestañas en el grupo, abre una pestaña nueva con una shell en el worktree seleccionado (decisión 7); un error usa `error` como `openTab`. `terminal.focusPane(sessionId)`; `terminal.setRatio(layoutId, splitId, ratio)`. `closeSession` y `exited` usan `removePane`; sin hojas, se va la pestaña. `lookingAt(s, id)` pasa a: `visiblePanes(s).includes(id) && s.deskVisible && windowFocused()`, y `set()` limpia la marca de todos los paneles visibles.
- `<TabPanes layout visible />`: dentro de `.terminal-body`, cada sesión de la pestaña en su `.pane` con `style` absoluto en `%` desde `paneRects` (`on` si es `focus`), con los botones `Split right`, `Split down` y `Close pane` arriba a la derecha; `onMouseDown` en el panel llama `focusPane`. El orden en el DOM sigue siendo el de creación. `<PaneDivider dir ratio onRatio label />`: `role="separator"`, flechas ±0.05, arrastre con pointer capture como `ResizeHandle`.

- [ ] **Paso 1: tests que fallan**:
  - `panes.test.ts`: dividir una hoja en `row` da dos rects de `w: 0.5`; dividir de nuevo el de la derecha en `column` da tres rects que suman área 1; `removePane` del medio deja el hermano con su rect completo; `setSplitRatio` respeta el tope; quitar la última hoja da `null`.
  - `terminal.test.ts`: `split opens a shell in the active tab's worktree` (Foco 5: con la última sesión abierta en B pero A seleccionado, `client.terminal.open` recibe la ruta de A); `split with a target splits that pane, not the focused one`; `split with no tab opens a shell tab`; `closing the last pane closes the tab`; `a pane that exits in the background leaves its sibling` (Foco 2); `a split tab is one tab in the bar`.
  - `alerts.test.ts`: `a visible pane that is not focused raises no alert`; con la pestaña en otra pestaña o el Desk oculto, sí.
  - `TabPanes.test.tsx`: `splitting keeps the first terminal mounted` (el mismo nodo DOM de `terminal-term-1` antes y después de `Split right`); clic en un panel lo enfoca y le pone `on`; `Close pane` con proceso vivo pide la confirmación de siempre; el divisor con flecha derecha sube el `ratio`; el título de la pestaña es el del panel enfocado y el punto de esperando aparece si **cualquier** panel espera.
- [ ] **Paso 2:** fallan; implementar. `TerminalView` enfoca la xterm cuando `visible && focused`.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): paneles divididos con bordes arrastrables`.

### Tarea 5: atajos completos

**Archivos:**
- Modificar: `views/Desk.tsx`, `views/Desk.test.tsx`, `views/Home.tsx`, `views/Home.test.tsx`, `store/terminal.ts`, `store/terminal.test.ts`, `shared/components/{CloseTerminal,TerminalTabs,NewTerminalButton,NewTerminalButton.test}.tsx`, `frontend/src/App.tsx`, `frontend/src/layout.test.tsx`

**Interfaces:**
- Consume: `useShortcuts`, `Shortcut`, `dialogOpen` (tarea 1); `revealDesk` (2a); store de tareas 2a–4.
- Produce:
  - `terminal.goToTab(n: number)` (1-based en el grupo seleccionado; sin esa pestaña no hace nada), `terminal.stepTab(delta: 1 | -1)` (circular dentro del grupo), `terminal.closeGroup(group)`, `terminal.requestNewTab()` (suma `newTab` y llama `revealDesk()`). `TerminalState.newTab: number`.
  - `useCloseTerminal()` suma `requestGroup(group)`: pregunta con `client.terminal.list()` si alguna está `active`, con el texto de varias de las restricciones globales.
  - `NewTerminalButton` abre su menú cuando `newTab` cambió, es el del grupo seleccionado **y** `deskVisible` es verdadero: guarda el `newTab` pendiente y abre en el render en que el Desk ya está a la vista, así el `CliMenu` se ancla a un botón con posición real.
  - Prop nueva `keys = true` en `Desk`; App pasa `keys={!paletteOpen}` (la tarea 6b suma `finderOpen`); Home no tiene paleta.

Reglas, en un `useShortcuts` del `Desk` (montado en App y Home); todo lo reconocido ya se consume en la tarea 1. Si `!keys` o `dialogOpen()`, no actúa. Con `deskVisible` falso, `new-tab`, `split`, `go-to-tab`, `prev-tab`, `next-tab` llaman `revealDesk()` y actúan (⌘⇧[ ] es extra intencional); `close-pane` y `close-worktree-tabs` no hacen nada. `close-pane` cierra el panel enfocado (con `requestSession`), y si era el único, la pestaña. `split` es `terminal.split('row')`. Todo opera solo sobre `groupLayouts(selected)`.

- [ ] **Paso 1: tests que fallan** (`Desk.test.tsx` y `layout.test.tsx`, con `fireEvent.keyDown(window, { metaKey: true, code })`):
  - `⌘1…⌘9 jump within the selected worktree only` (anti-objetivo: con 2 pestañas en A y 3 en B, ⌘3 en A no hace nada).
  - `⌘⇧] and ⌘⇧[ cycle the worktree's tabs` y `never land on another worktree's tab` (con pestañas de B intercaladas en `layouts` entre las de A, recorrer A ida y vuelta nunca activa una de B).
  - `⌘W closes the focused pane, then the tab`; `⌘W in Other terminals closes only those` (Foco 1).
  - `⌘⇧W closes every tab of the worktree and asks when one is running`; B queda intacto.
  - `⌘D splits side by side with a shell`; `⌘T opens the new-terminal menu in the current worktree`.
  - `⌘T from Tasks brings the Desk up and anchors the menu to its button` (el `CliMenu` aparece después de que el Desk es visible, con `top` mayor que 0).
  - `outside the Desk ⌘T, ⌘D and ⌘2 bring it up and act` (vista Tasks); `outside the Desk ⌘W and ⌘⇧W do nothing` (Foco 4); `with the palette open ⌘W does nothing` (Foco 4).
  - `Home.test.tsx`: `⌘W with Start in front does nothing`; `⌘E does nothing on Home`.
- [ ] **Paso 2:** fallan; implementar.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): atajos de pestañas, paneles y worktree`.

### Tarea 6a: archivos, editores y Settings › Editor

**Archivos:**
- Crear: `desktop/internal/gitsvc/files.go`, `gitsvc/files_test.go`, `desktop/internal/bridge/editors.go`, `bridge/editors_test.go`, `frontend/src/lib/editorPref.ts`, `lib/editorPref.test.ts`, `frontend/src/shared/components/settings/Editor.tsx`
- Modificar: `desktop/internal/bridge/{bridge,git,bridge_test}.go`, `desktop/internal/shell/bridgeshim.go`, `frontend/src/client/{types,bridgeClient}.ts`, `client/bridgeClient.test.ts`, `frontend/src/test/fakeClient.ts`, `frontend/src/types.ts` (`SettingsSection` suma `'editor'`), `shared/components/SettingsNav.tsx`, `views/Settings.tsx`, `views/Settings.test.tsx`, `shared/api.md` (`GitPort.listFiles` e `interface EditorPort`, junto a `ProjectPort`), `AGENTS.md` (archivos y editor en la sección Desktop)

**Interfaces:**
- Produce (Go):
  - `(s *Service) ListFiles(ctx) ([]string, bool, error)`: `ls-files -z --cached --others --exclude-standard`, sin duplicados, sin las rutas que no existen en disco (`os.Lstat`), tope 20 000 y `truncated`.
  - `GitListFiles() (FileListDTO, error)` con `FileListDTO{Files []string; Truncated bool}` (JSON `{files, truncated}`), sobre el worktree seleccionado (`linked`).
  - `EditorDTO{ID, Name string; Installed bool}`; `EditorList() []EditorDTO` (`vscode` → `Visual Studio Code`, `cursor` → `Cursor`, en ese orden); `EditorOpen(editor, path string) error`: `bad_request` con editor desconocido o una ruta que sale del worktree (`filepath.Rel` empieza con `..` o es absoluta), `editor_missing` si no está instalado; si no, `b.OpenWith(app, root, filepath.Join(root, path))`.
  - Campos de `Bridge` para los tests: `AppInstalled func(app string) bool` y `OpenWith func(app string, paths ...string) error`, con valores por defecto `open -Ra` y `open -a`. Los tres métodos van al shim y a `TestMethodSetMatchesBridgeApi`.
- Produce (TS): `client.git.listFiles(): Promise<{ files: string[]; truncated: boolean }>`, `client.editors: { list(): Promise<Editor[]>; open(editor: string, path: string): Promise<void> }` con `type Editor = { id: 'vscode' | 'cursor'; name: string; installed: boolean }`; `loadEditor(): string | null`, `saveEditor(id)`, `pickEditor(pref: string | null, list: Editor[]): Editor | null` (la preferencia si está instalada, si no el primero instalado).
- `settings/Editor.tsx`: `fieldset` con radios como `Appearance` (`Visual Studio Code`, `Cursor`; uno no instalado va deshabilitado con `Not installed`). Sección `Editor` en el grupo App de `SettingsNav`.

- [ ] **Paso 1: tests Go que fallan**:
  - `files_test.go`: `TestListFilesRespectsGitignore` (un ignorado no sale, uno nuevo sin agregar sí); `TestListFilesSkipsDeletedFiles` (un archivo commiteado y borrado del disco no sale); `TestListFilesInLinkedWorktree`; `TestListFilesCaps` (con el tope bajado por una variable del paquete).
  - `editors_test.go`: `TestEditorOpenPassesWorktreeAndFile` (con un worktree seleccionado, `OpenWith` recibe `Visual Studio Code`, la ruta del worktree y el archivo absoluto); `TestEditorOpenRejectsEscapes` (`../x`, `/etc/passwd`); `TestEditorOpenNotInstalled`; `TestEditorListOrder`; un archivo con espacios llega entero.
- [ ] **Paso 2:** `cd desktop && go test -race ./internal/gitsvc/ ./internal/bridge/ ./internal/shell/` falla; implementar; verde.
- [ ] **Paso 3: tests TS que fallan**:
  - `editorPref.test.ts`: la preferencia instalada gana; sin preferencia, VS Code antes que Cursor; ninguno da `null`.
  - `bridgeClient.test.ts`: `listFiles`, `editors.list` y `editors.open` llegan a sus métodos.
  - `Settings.test.tsx`: `the Editor section saves the choice and disables a missing editor`.
- [ ] **Paso 4:** fallan; implementar. Documentar `listFiles` y `EditorPort` (con sus códigos `bad_request`, `editor_missing`) en `shared/api.md`.
- [ ] **Paso 5:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): lista de archivos, editores y Settings › Editor`.

### Tarea 6b: buscador ⌘P

**Archivos:**
- Crear: `frontend/src/shared/components/Finder.tsx`, `shared/components/Finder.test.tsx`
- Modificar: `store/workspace.tsx` (`finderOpen`, acción `set-finder`, `useShortcuts` para `search`), `shared/components/Overlays.tsx`, `frontend/src/App.tsx` (`keys={!paletteOpen && !finderOpen}`)

**Interfaces:**
- Consume: `client.git.listFiles`, `client.editors`, `pickEditor` (6a); `terminal.select`, `selectWorktree`, `revealDesk` (2a); `tabTitle` (3).
- `<Finder />`: `Dialog` como `Palette`, un `combobox` con grupos `Tasks` (abre el detalle), `Tabs` (todas, con el nombre del worktree; `terminal.select`), `Worktrees` (`selectWorktree` + `revealDesk`), `Files` (del worktree seleccionado; `client.editors.open`). Los archivos se cargan al abrir, **después** de que el contexto de Git aplicó el worktree seleccionado: `workspace.tsx` expone `gitContextReady: string` (la ruta ya seleccionada en el bridge) y el Finder espera a que coincida con `activeWorktree` antes de llamar `listFiles`, para no listar el worktree anterior. Filtro: todas las palabras de la consulta contenidas, sin mayúsculas; hasta 8 por grupo y 50 archivos. Sin editor instalado, `Files` muestra una sola fila `No editor found · Choose one in Settings` que abre Settings en `editor`. Flechas y Enter como la paleta. `paletteOpen` y `finderOpen` se excluyen: abrir uno cierra el otro.

- [ ] **Paso 1: tests que fallan** en `Finder.test.tsx`: `⌘P opens it, also from a text field`; `groups results by kind`; `a tab of another worktree switches worktree and tab` (Foco 3); `files come from the selected worktree and open in the editor`; `right after switching worktree it lists the new one, never the old` (`listFiles` se llama una sola vez, después del `select` del bridge); `without an editor the files row leads to Settings`; `Enter runs the highlighted result`; `opening the palette closes the finder`.
- [ ] **Paso 2:** fallan; implementar.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(terminales): buscador ⌘P`.

### Tarea 7: capturas, suites y cierre

**Archivos:**
- Modificar: `frontend/src/index.css` (solo lo que muestren las capturas), `docs/ROADMAP.md` (fila de terminales y pestañas ✅), `docs/PENDIENTES.md` (menores diferidos)

- [ ] **Paso 1: app real.** `desktop/scripts/build-frontend.sh`; server de desarrollo en `:8788` (ver `AGENTS.md`); frenar el desktop si corre (`pgrep -f "go-build.*/teamup$"`) y lanzar `cd desktop && go run ./cmd/teamup` en background. Proyecto con clon y 3 worktrees: en cada uno 2 pestañas de Claude y 1 de Codex, y una pestaña con 3 paneles.
- [ ] **Paso 2: capturas** (`screencapture -x -l <id de ventana>`) en oscuro y claro, con la ventana a 1280×800 y 1024×700: Desk de cada worktree, sidebar con la marca de esperando y `Other terminals`, pestaña dividida con el panel activo, menú "+", buscador ⌘P con los cuatro grupos, Settings › Editor, Home con pestañas y Start. Mirar cada una y revisar la cascada de CSS de lo que se vea mal antes de dar algo por terminado.
- [ ] **Paso 3: prueba manual en la app:** Shift+Enter inserta salto sin enviar en Claude Code y en Codex (y con un IME activo no rompe la composición); ⌘W nunca cierra la ventana (tampoco fuera del Desk) y ningún atajo hace sonar el beep; ⌘T desde Tasks trae el Desk y abre el menú anclado al "+"; ⌘T/⌘D/⌘1…9 con el foco en la terminal y en un campo de texto; cambiar de worktree no corta lo que corre en el otro (un `sleep 30; echo ok` sigue y la salida está al volver); arrastrar pestañas (el scrollback de la movida sigue) y bordes; ⌘P abre un archivo en VS Code y en Cursor.
- [ ] **Paso 4: suites completas:** `cd desktop && go test -race ./...`, `cd frontend && npx tsc -b && npx vitest run && npm run lint && npm run build`. `server/` no se toca, no hace falta correrlo.
- [ ] **Paso 5:** commit `feat(terminales): capturas y cierre de vista por worktree, paneles y atajos`, y relanzar el desktop con el frontend nuevo.

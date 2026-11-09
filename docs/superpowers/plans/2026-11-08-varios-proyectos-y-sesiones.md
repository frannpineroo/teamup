# Varios proyectos a la vez e historial de sesiones — plan de implementación

> **Para quien ejecuta:** SUB-SKILL REQUERIDA: superpowers:subagent-driven-development (recomendada) o superpowers:executing-plans, tarea por tarea. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** cambiar de proyecto (o ir a Home) no corta ningún agente y cada proyecto vuelve como quedó; los avisos de agentes son por proyecto y llegan al selector; y un panel "Sessions" lista las sesiones de Claude Code y Codex de esta Mac, con su estado en vivo, para retomarlas con un clic.

**Arquitectura:** el store `store/terminal.ts` sigue siendo global pero cada sesión lleva su `project` (`''` = Home) y cada proyecto tiene su **vista** (`layouts`, `known`, `selected`, `activeBy`); los campos de arriba del store son siempre la vista del proyecto que se mira, así los selectores de hoy no cambian. Las xterm dejan de vivir en `TerminalView`: un registro de módulo (`lib/xtermRegistry.ts`) las crea una vez por sesión y las cuelga del slot que las muestra, así el remontaje de `WorkspaceProvider` (que sigue con `key={screen.id}`) no las destruye y la salida de un proyecto en segundo plano sigue entrando al buffer. Navegar ya no llama `terminal.closeAll()` ni `projects.close()`: los sync de cada proyecto abierto siguen corriendo en el mapa del bridge. En Go, el worktree seleccionado pasa a ser **por workspace** (`WorktreeSelect(workspaceID, path)`), `termsvc` suma el evento `terminal:state`, un paquete nuevo `agentsessions` indexa los JSONL de Claude Code y Codex con caché por tamaño y fecha, y `TerminalResume` abre una sesión retomada en un workspace explícito.

**Tecnología:** React/TS + xterm.js 5, vitest; Go (Wails v3.0.0-beta.17), `encoding/json` línea a línea.

**Spec:** `docs/superpowers/specs/2026-11-08-varios-proyectos-y-sesiones-design.md`

## Restricciones globales

- Solo `desktop/` y `frontend/`, más documentación en `shared/api.md` (puertos nuevos del desktop) y `AGENTS.md`. Sin cambios en `server/` ni en `shared/entities.md`.
- Solo lectura de `~/.claude/projects` y `~/.codex/sessions`: ningún código abre esos archivos para escribir.
- Componentes solo en `frontend/src/shared/components`. UI mínima estilo R5, sin selects nativos, sin botones de volver ni avisos de salida extra; `index.css` sin selectores duplicados.
- Textos de UI en inglés, exactos: `Sessions`, `Worktree`, `Project`, `All`, `Search sessions`, `<n> of <m> sessions`, `Show more`, `No sessions`, `Refresh`, `Resume`, `Copy session ID`, `Copy resume command`, `Folder deleted`, `<Agent name> not installed` (`Claude Code not installed`, `Codex not installed`), `1 message` / `<n> messages`, `1 subagent` / `<n> subagents`, `Working`, `Waiting` (aria). Confirmación de sesión reciente: `This session changed less than a minute ago and may be open in another terminal. Resume it anyway?`, botones `Cancel` / `Resume`. Aviso de Codex sin carpeta (primera línea de la pestaña): `Folder <dir> no longer exists · Resumed in <newDir>`.
- Anti-objetivo: ningún camino de navegación (selector, Home, notificación, alerta, ⌘P, retomar) llama `terminal.closeAll()`, `terminal.closeProject()` ni `client.terminal.close()`. Cada tarea que toca navegación lleva un test que lo pruebe.
- Anti-objetivo: un aviso de un agente de delfin nunca se ve en la barra ni en el sidebar de oikos.
- TDD: test que falla, implementación, verde. Un commit local por tarea, con la línea `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Los tests existentes se actualizan, no se borran. Go: `cd desktop && go test ./...`; frontend: `cd frontend && npx tsc -b && npx vitest run`.

**[Cambio de spec, en el mismo PR]** El spec dice que "Close project" pasa a ser ir a Home y que hoy `signOut` pasa por `leave()`. En el código no hay ningún "Close project" en un menú: `closeProject()` solo lo llaman `settings/LeaveProject.tsx` y `settings/DangerZone.tsx`, después de salir del proyecto o borrarlo, y `signOut` hoy no confirma. El plan hace que `closeProject()` cierre **solo las terminales de ese proyecto** (ya no es accesible) y vuelva a Home, y que `signOut` pida la confirmación de `LeaveDialog` contando las pestañas de todos los proyectos. La tarea 4 corrige la sección "Estado actual" y "Terminales que sobreviven" del spec para decir esto.

## Decisiones del builder

1. **Vista por proyecto con espejo.** `TerminalState` suma `project: string` (proyecto que se mira, `''` = Home) y `views: Record<string, ProjectView>`, con `ProjectView = { layouts: TabLayout[]; known: string[]; selected: string; activeBy: Record<string, string> }`. Los campos de arriba `layouts`, `known`, `selected`, `activeBy` son siempre `views[project]` (se escriben juntos en `set()`), así `groupOf`, `groupLayouts`, `activeLayout`, `visiblePanes`, `groupWaiting` y `activeWorktree` no cambian. Las acciones sobre una sesión (`exited`, `closeSession`, `closeLayout`, `select`, `rename`, `focusPane`, `split`) buscan el proyecto en `tab.project` y aplican el cambio a esa vista; si no es la actual, la de arriba no se toca. `tabs`, `waiting` y `agentStates` son globales. `setProject` lo llama **solo** `session.tsx`, de forma síncrona antes de `setScreen`, así el `WorkspaceProvider` nuevo ya monta con su vista.
2. **Nada asíncrono escribe en la vista equivocada.** Hoy `resetWorktreesStore()` corre en el cleanup del provider y llama `terminal.setWorktrees([])`; con el punto 1 ese cleanup corre después de `setProject` y borraría `known` del proyecto nuevo. `resetWorktreesStore()` deja de llamar a `terminal`. `terminal.setWorktrees(list, project: string)` aplica a la vista de `project`, no a la actual; `worktrees.read`/`reload`/`create`/`rename`/`remove` toman `const key = terminal.getState().project` **antes** del `await`, se lo pasan, y si al resolver `key` ya no es el proyecto actual no tocan la lista del módulo `worktrees`. Lo mismo `openTab` y `split`: el proyecto (y el worktree) de la pestaña nueva se toman antes del `await` de `client.terminal.open`, así una pestaña abierta en P1 que resuelve después de pasar a P2 queda en P1.
3. **Registro de xterm.** `lib/xtermRegistry.ts` crea la `Terminal` de una sesión la primera vez que se monta su slot, dentro de un `div.terminal-view` propio que se mueve con `appendChild` entre slots y nunca se re-crea. Las suscripciones `client.terminal.onData`/`onExit`, el handler de teclado (Shift+Enter, atajos), `onResize`, el tema y la escritura viven en el registro, no en el componente. `TerminalView` pasa a ser solo el slot: monta, `attach`, `fit` cuando es visible, `detach` al desmontar. Se hace `dispose` cuando la sesión sale de `terminal.getState().tabs` (el registro se suscribe al store una sola vez). Elegido sobre guardar el scrollback en Go: no hay que reproducir el estado del emulador (modo alternativo, colores, cursor) y el agente que redibuja la pantalla sigue viéndose bien.
4. **Los sync siguen.** Navegar ya no llama `client.projects.close()`: el bridge ya guarda un `syncsvc.Workspace` por id, los proyectos que no se miran siguen sincronizando y, al volver, `Snapshot` lee el store local al día. Las tareas asignadas ya se leen de todos los proyectos (`assignment_cursor`), sin cambios. `projects.close()` queda para `closeProject()` y `lost()`. `SignOut` ya detiene todos (`TestSignOutStopsWorkspaces`).
5. **Git y terminales por workspace en el bridge.** Con varios proyectos vivos, `Bridge.active` deja de servir para todo lo que no sea las lecturas de Git de la vista. `Bridge.selected` pasa de `string` a `map[string]string` (workspace → worktree); `setActive` ya no lo borra (sí `git`/`gitFor`). `WorktreeSelect(workspaceID, path string) error` valida contra los worktrees de ese workspace. `linked(ctx)` pasa a ser `linkedFor(ctx, workspaceID)` y `linked(ctx)` queda como `linkedFor(ctx, b.activeID())`. **`TerminalOpen` suma `workspaceID` como primer parámetro** (`''` = Home: `$HOME`, sin clon ni `Worktree`), `terminalDir` y `isWorktree` usan ese id, y el `OnExit` de cada terminal es `func() { b.scanPushes(workspaceID) }`: los pushes de un agente de delfin se leen contra delfin aunque se mire oikos. **`CloseWorkspace(workspaceID string)`** cierra ese id y no el activo. Así volver a un proyecto con B seleccionado deja B como contexto de Git aunque `Snapshot` cambie `active` después del `select`, una terminal de Home nunca abre en el clon del último proyecto, y `lost(P2)` con P1 activo no detiene P1. `linkTo` borra `selected[id]` cuando cambia la carpeta.
6. **Avisos y navegación.** `alerts.setOpenProject(open)` pasa a `alerts.setNavigate(go: (projectKey: string) => void)` (`''` va a Home) y `alerts.setProject(name)` a `alerts.setProjectName(nameOf: (projectKey: string) => string | null)`: el cuerpo del aviso nombra el proyecto **de la pestaña** (`delfin · Claude Code`), no el que se mira. `revealSession(sessionId)` en `alerts.ts` hace `terminal.select(id)` y, si `tab.project !== terminal.getState().project`, `go(tab.project)`. Lo usan `openTarget` (notificación y alerta), la paleta y el panel Sessions. El toast en la app de un agente de otro proyecto se sigue mostrando, con el nombre de su proyecto.
7. **Puntos del selector.** Proyecto con agente que espera sin ver: punto `.tab-waiting` (el mismo azul relleno de la pestaña y del sidebar, así "agente" se ve igual en toda la app). Tareas asignadas nuevas: `.new-dot` que **dentro de `.project-menu` y del botón** pasa a ser un anillo azul (borde 1.5px, sin relleno); en Home no cambia. Orden en la fila: nombre, punto de agente, punto de tareas. Botón cerrado: `.tab-waiting` a la derecha del nombre cuando `othersWaiting`. aria-label: `<name>, agent waiting`, `<name>, new tasks for you`, o los dos separados por coma; el botón suma `, agent waiting in another project` a su label.
8. **Estado del agente en Go.** El estado lo decide Go, que sabe qué corre en primer plano; el frontend no lo deduce de `cli` (una pestaña de Codex sin instalar escribe el comando de instalación, y un agente del que se salió a la shell ya no es un agente). Evento nuevo `terminal:state` `{id, state}` con `state` ∈ `working`, `waiting`, `''` (sin agente en primer plano), emitido solo cuando cambia. **Trabajando:** mismo turno que fase 13; un turno armado por input del usuario pasa a `working` la primera vez que llega salida `minWork` (1s) o más después del último input (el eco del tecleo llega antes, y cada tecla mueve `lastInput`) y el programa en primer plano es un agente (una sola consulta de `ps` por turno, `probed`). **Esperando:** cada vez que hay `Silence` (5s) sin salida después de salida nueva (armado o no), una consulta de `ps`: agente en primer plano → `waiting`, si no → `''` (excepción: con el turno armado, sin trabajo todavía —solo eco— y sin `working` previo, un agente en primer plano está arrancando: no cambia estado ni desarma el turno, así un agente que tarda más que `Silence` en imprimir igual avisa al terminar). Así una pestaña recién abierta o retomada pasa a `waiting` cuando el agente termina de dibujar, una interrumpida con Esc sale de `working`, y salir a la shell da `''`. Cuando además corresponde `terminal:waiting` (turno armado con `minWork`, o campana), `terminal:state` `waiting` sale antes. El frontend guarda `agentStates: Record<string, 'working' | 'waiting'>` y una pestaña sin entrada no muestra estado.
9. **Parseo de sesiones.** Paquete `desktop/internal/agentsessions`, lectura línea a línea con `bufio.Reader.ReadBytes('\n')` (las líneas de tool results pasan del tope de `Scanner`); una línea que no es JSON válido o no tiene la forma esperada se saltea, incluida la última a medio escribir. **Claude Code:** `~/.claude/projects/*/<uuid>.jsonl` (no entra en subcarpetas); id = nombre sin extensión; `Dir` = primer `cwd`; mensaje del usuario = línea `type:"user"`, `isSidechain` falso, `isMeta` falso, con `message.content` string o con ítems `type:"text"` (las listas de `tool_result` no cuentan), y cuyo texto no empieza con `<` (comandos y salidas locales); si ninguno pasa ese filtro la sesión no se lista. Respuesta = línea `type:"assistant"` con al menos un ítem `text`; `LastReply` es el último texto, `Model` el último `message.model`. `Messages` = prompts del usuario + respuestas con texto. `Subagents` = archivos `agent-*.jsonl` en `<uuid>/subagents/`. **Codex:** `~/.codex/sessions/**/rollout-*.jsonl`; `session_meta.payload`: `id`, `cwd`, `source`, `parent_thread_id`. Con `parent_thread_id` o `source` objeto es subagente: no se lista y suma 1 a `Subagents` del padre. Con `source == "exec"` (`codex exec`, sin interacción) **no se lista**: `codex resume` abre sesiones interactivas y una fila que no se puede retomar es un anti-objetivo. Prompt = `event_msg` con `payload.type == "user_message"` (`payload.message`); respuesta = `event_msg` con `payload.type == "agent_message"`. Las historias importadas solo traen `response_item` con `payload.type == "message"`: rol `user` es prompt y `assistant` respuesta, con texto = ítems `input_text`/`output_text` de `payload.content` (se ignoran los que empiezan con `<`, contexto inyectado); cuentan solo si el archivo no tiene mensajes `event_msg`, porque las sesiones nativas escriben ambas formas; `Model` = último `turn_context.payload.model`. Ambos: `StartedAt` = primer `timestamp`, `UpdatedAt` = último `timestamp` (o la fecha del archivo si no hay), `ModifiedAt` = fecha del archivo, textos recortados a 2000 runas. Caché `map[path]{size, modTime, parsed}` con **solo** lo que sale del archivo (incluido, en Codex, el `parent_thread_id` y `source`); un archivo con el mismo tamaño y fecha no se vuelve a leer. Lo que no depende del archivo se calcula en cada `List`: `DirExists` (`os.Stat(Dir)` es carpeta), `Subagents` de Claude Code (lectura de `<uuid>/subagents/`) y de Codex (hijos en la caché con ese `parent_thread_id`).
10. **Retomar en Go.** `TerminalResume(workspaceID, agent, sessionID, dir string, cols, rows int) (termsvc.Info, error)` con `workspaceID` explícito (el proyecto puede no ser el activo todavía). `agent` ∈ `claude`, `codex`; `sessionID` con `^[A-Za-z0-9-]+$`; CLI instalado según `CLIs.Detect` o error `cli_missing`. Input `claude --resume <id>\r` o `codex resume <id>\r`, título `agentcli.Find(agent).Name`. `dir` inexistente: Claude Code → `session_folder_missing`; Codex → abre en el clon de `workspaceID` (`$HOME` sin clon) con `Notice` = `Folder <dir> no longer exists · Resumed in <newDir>`. `Info.Worktree` = la carpeta donde abrió. No usa `isWorktree`: una carpeta que no es worktree va a `Other terminals` del lado del frontend. `OnExit` = `scanPushes(workspaceID)`. **A qué proyecto va una carpeta** lo decide Go con `WorkspaceForDir(dir string) (string, error)`: para cada carpeta de `RecentFolders`, `dir` es el clon o un worktree de `git worktree list` de ese clon (incluye los sueltos creados fuera de teamup); si no aparece en ninguno (worktree ya borrado), `dir` empieza con `<clon>.worktrees/`; si no, `''`. **Recién modificada** se decide al hacer clic con `AgentSessionModified(agent, sessionID string) (time.Time, error)`, que hace `os.Stat` del archivo, no con la lista cacheada.
11. **Asociar pestañas y sesiones** (`lib/sessionMatch.ts`), pura y recalculada en cada carga de la lista, nunca guardada: un agente puede empezar otra sesión en la misma pestaña (`/clear`, salir y volver a entrar). Candidatas de una pestaña de agente con `worktree` no vacío: las sesiones del mismo agente y la misma carpeta que son `tab.session` (pestaña retomada) o con `StartedAt >= openedAt - 2s`; gana la de `UpdatedAt` más reciente. Si hay dos pestañas del mismo agente y carpeta, ninguna de ellas se asocia salvo la retomada con su propio `tab.session` mientras no aparezca otra sesión posterior en esa carpeta.
12. **Sessions en el panel.** `RightTab = 'files' | 'git' | 'sessions'`; `Sessions` se dibuja **antes** del chequeo de carpeta vinculada (`LinkRepo` no se muestra en esa pestaña). Ícono `icons.history` (agregarlo a `ui.tsx` si no está, trazo de reloj de 16px como los otros). Página de 50 filas; `Show more` suma 50. `<n> of <m> sessions`: `n` = las que pasan el buscador en el alcance, `m` = todas las del alcance. Hora con `relativeTime` de `lib/names.ts`.

## Foco de revisión

1. **Un agente de un proyecto en segundo plano termina** mientras se mira otro: el punto aparece en el botón del selector y en la fila de ese proyecto, nunca en la barra ni el sidebar del actual; la notificación de macOS y el toast nombran su proyecto, y un clic cambia de proyecto, worktree y pestaña. Test en tareas 4 y 5.
2. **Volver a un proyecto con un worktree no principal seleccionado:** vuelve B, sus pestañas y la activa, y el contexto de Git es B aunque `Snapshot` cambie el workspace activo del bridge después del `select`. Test en tareas 1 y 2.
3. **Salida mientras el proyecto no se ve** (agente que sigue escribiendo, o que pasa a pantalla alternativa): al volver, la xterm es la misma (mismo nodo, mismo buffer) y muestra todo lo que salió; una sesión que termina en segundo plano libera su xterm. Test en tarea 3.
4. **Retomar en un proyecto que todavía no se abrió en esta corrida** (sin vista) o en un worktree borrado del proyecto actual: se crea la vista y la pestaña queda seleccionada al llegar; Claude Code en carpeta borrada no abre nada y la fila dice `Folder deleted`; Codex abre en el clon con el aviso. Test en tareas 8 y 10.
5. **Archivos de sesión raros:** línea a medio escribir de un agente que corre, línea de varios MB, JSON inválido, sesión sin prompts, carpeta `subagents/` sin padre: el índice se arma igual y nunca devuelve error por un archivo; un archivo que crece se vuelve a leer. Test en tarea 7.

---

### Tarea 1: store de terminales por proyecto

**Archivos:**
- Modificar: `frontend/src/store/terminal.ts`, `store/terminal.test.ts`, `store/worktrees.ts`, `store/worktrees.test.ts`, `store/session.tsx` (solo las llamadas a `setProject`), `store/session.test.tsx`

**Interfaces:**
- Produce en `store/terminal.ts`:
  - `TerminalTab` suma `project: string`, `openedAt: number` (ms) y `session?: string` (id de la sesión con la que se retomó; decisión 11).
  - `ProjectView` y los campos `project`, `views`, `agentStates: Record<string, 'working' | 'waiting'>` de `TerminalState` (decisiones 1 y 8).
  - Acciones: `setProject(key: string)`; `setWorktrees(list, project: string)` (decisión 2); `openTab(...)` y `split(...)` mantienen su firma y toman el proyecto y el worktree **antes** del `await`; `addTab(info: TerminalInfo, project: string, opts?: { session?: string }): void` (agrega una sesión ya abierta en Go a la vista de `project`, creándola vacía si no existe, y la selecciona en esa vista); `closeProject(key: string): Promise<void>` (cierra en Go y borra las sesiones y la vista de ese proyecto); `setAgentState(id: string, state: 'working' | 'waiting' | '')` (`''` borra la entrada). `closeAll()` también vacía `views` y `agentStates`.
  - Selectores: `projectWaiting(key: string): (s) => boolean`; `othersWaiting(s): boolean` (alguna sesión en `waiting` con `project !== s.project`); `agentState(s, id): 'working' | 'waiting' | null`; `projectTabCount(s, key): number`. `liveTabCount(s)` sigue contando todos los proyectos.
- Produce en `store/worktrees.ts`: `resetWorktreesStore()` sin llamar a `terminal`; las lecturas toman el proyecto antes del `await` (decisión 2).
- `session.tsx`: `openProject`, `goHome`, `lost`, `closeProject`, `signOut` y `onAuthExpired` llaman `terminal.setProject(key)` de forma síncrona antes de `setScreen` (en esta tarea `leave()` sigue cerrando todo; la tarea 4 lo cambia).

- [ ] **Paso 1: tests que fallan** en `terminal.test.ts`:
  - `each project keeps its own view`: en P1 abrir 2 pestañas en A y seleccionar B; `setProject('P2')` muestra `layouts` vacío y `selected === ''`; `setProject('P1')` vuelve con `selected === B`, las dos pestañas de A y `activeBy[A]` como estaba (Foco 2).
  - `a session exits in a background project`: con P2 actual, `exited` de la única pestaña de P1 no cambia `layouts`, `selected` ni `activeBy` de arriba; `views.P1.layouts` queda vacío; `tabs` ya no la tiene.
  - `waiting is per project`: `markWaiting` de una de P1 con P2 actual: `othersWaiting` verdadero, `projectWaiting('P1')` verdadero, `groupWaiting` de cualquier grupo de P2 falso; volver a P1 y mirarla la borra.
  - `select of another project's session edits that view only`: con P2 actual, `select(idP1enB)` deja `views.P1.selected === B` y `project === 'P2'`.
  - `addTab opens into a project that has no view yet` (Foco 4).
  - `a tab that opens after switching project stays in its project`: `openTab` en P1 con `client.terminal.open` pendiente, `setProject('P2')`, resolver: la pestaña tiene `project === 'P1'` y está en `views.P1`, no en `layouts` de P2. Igual con `split`.
  - `closeProject closes only that project's sessions`: `client.terminal.close` recibe solo los ids de P1.
  - `agentState`: sin entrada → `null`; `setAgentState(id, 'working')` → `working`; `''` → `null`; `exited` borra la entrada.
  - `setWorktrees after switching back keeps the selection`: `setProject('P1')` y luego `setWorktrees(misma lista, 'P1')` deja `selected === B`.
  - `worktrees.test.ts`: `reset does not touch the terminal views`; `a reload that resolves after switching project changes nothing` (Foco 2: `reload` en P1 pendiente, `setProject('P2')`, resolver: `views.P2.selected` y la lista del módulo no cambian).
  - `session.test.tsx`: `opening a project sets the terminal project before it renders`.
- [ ] **Paso 2:** `cd frontend && npx vitest run src/store/terminal.test.ts src/store/worktrees.test.ts src/store/session.test.tsx` falla.
- [ ] **Paso 3:** implementar (decisiones 1 y 2). Los tests de hoy siguen en `project = ''` sin cambios salvo los que construyen `TerminalTab` a mano (sumar `project`, `openedAt`).
- [ ] **Paso 4:** `npx tsc -b && npx vitest run` en verde. Commit `feat(proyectos): vista de terminales por proyecto en el store`.

### Tarea 2: Git y terminales por proyecto en el bridge

**Archivos:**
- Modificar: `desktop/internal/bridge/bridge.go` (campo `selected`), `bridge/git.go` (`setActive`, `linked`/`linkedFor`, `linkTo`), `bridge/worktrees.go` (`WorktreeSelect`, `isWorktree`), `bridge/terminal.go` (`TerminalOpen`, `terminalDir`), `bridge/pushes.go` (`scanPushes(workspaceID)`), `bridge/projects.go` (`CloseWorkspace`), sus tests (`git_test.go`, `worktrees_test.go`, `terminal_test.go`, `pushes_test.go` o donde se pruebe `scanPushes`, `projects_test.go`), `frontend/src/client/types.ts` (`WorktreePort.select`, `TerminalPort.open`, `ProjectPort.close`), `client/bridgeClient.ts`, `test/fakeClient.ts`, `store/terminal.ts` (`openTab`/`split` pasan su proyecto), `store/workspace.tsx:639`, `store/session.tsx` (`projects.close(id)`), `store/workspace.test.tsx`, `shared/api.md`

**Interfaces:**
- Consume: `TerminalTab.project` y el proyecto tomado antes del `await` (tarea 1).
- Produce Go (decisión 5): `WorktreeSelect(workspaceID, path string) error`; `TerminalOpen(workspaceID, cli, taskID string, taskSeq int, prompt string, cols, rows int, worktree string) (termsvc.Info, error)`; `CloseWorkspace(workspaceID string) error`; `linkedFor(ctx, workspaceID string) (Folder, *gitsvc.Service, error)`; `scanPushes(workspaceID string)`.
- Produce TS: `WorktreePort.select(workspaceId: string, path: string)`; `TerminalPort.open(workspaceId: string, cli: string, cols: number, rows: number, task?: TerminalTask, worktree?: string)` (`workspaceId` `''` en Home); `ProjectPort.close(workspaceId: string)`.

- [ ] **Paso 1: tests Go que fallan:**
  - `TestSelectedWorktreeSurvivesSwitchingProjects`: dos workspaces vinculados A y B, cada uno con un worktree; `Snapshot(A)`, `WorktreeSelect(A, wtA)`, `Snapshot(B)`, `Snapshot(A)`; la lectura de Git que use `git_test.go` lee `wtA` (Foco 2).
  - `TestSelectBeforeSnapshot`: con B activo, `WorktreeSelect(A, wtA)` y después `Snapshot(A)`: el contexto es `wtA`.
  - `TestWorktreeSelectChecksItsWorkspace`: `WorktreeSelect(A, wtB)` devuelve el error de hoy para un worktree desconocido.
  - `TestHomeTerminalOpensInHome`: con A activo y vinculado, `TerminalOpen("", "", ...)` abre en `$HOME` con `Info.Worktree == ""`.
  - `TestTerminalOpensInItsWorkspace`: con B activo, `TerminalOpen(A, ..., worktree=wtA)` abre en `wtA`; `TerminalOpen(A, ..., worktree=wtB)` da `errNoWorktree`.
  - `TestPushesAreScannedForTheTerminalsWorkspace`: con B activo, un push en el clon de A seguido del exit de una terminal de A genera el `git.push` en A.
  - `TestCloseWorkspaceClosesThatOne`: `Snapshot(A)`, `Snapshot(B)` falla o no, `CloseWorkspace(B)` deja A en el mapa y como activo.
  - `TestSnapshotAgainKeepsSyncRunning`: `Snapshot(A)`, `Snapshot(B)`, `Snapshot(A)` sin `CloseWorkspace`; el mapa tiene dos workspaces y ninguno fue detenido.
- [ ] **Paso 2:** `cd desktop && go test ./internal/bridge/` falla; implementar (decisión 5); actualizar los tests de hoy con las firmas nuevas; verde.
- [ ] **Paso 3: frontend.** `bridgeClient` y `fakeClient` con las firmas nuevas (el fake guarda `selected` por workspace y registra el workspace de cada `open`). `openTab`/`split` pasan el proyecto de la pestaña; `workspace.tsx` pasa `workspaceId` a `select`; `session.tsx` pasa el id a `projects.close`. Tests: `workspace.test.tsx` `the git context is selected for this project`; `terminal.test.ts` `a Home tab opens with no workspace` y `a project tab opens in its workspace`. `shared/api.md`: las tres firmas, "each project keeps its own selected worktree" y "a terminal belongs to the workspace it was opened in".
- [ ] **Paso 4:** `go test ./...` y `npx tsc -b && npx vitest run` en verde. Commit `feat(proyectos): git, terminales y pushes por proyecto en el bridge`.

### Tarea 3: xterm que sobreviven al cambio de proyecto

**Archivos:**
- Crear: `frontend/src/lib/xtermRegistry.ts`, `lib/xtermRegistry.test.ts`
- Modificar: `shared/components/TerminalView.tsx`, `shared/components/TerminalView.test.tsx`, `views/Desk.tsx`, `views/Desk.test.tsx`

**Interfaces:**
- Consume: `TerminalTab`, `terminal.getState().tabs`, `subscribeTerminal` (tarea 1).
- Produce: `attachXterm(tab: TerminalTab, slot: HTMLElement): { fit(): void; focus(): void }`; `detachXterm(id: string): void`; `xtermCount(): number` (para tests). `dispose` es interno (decisión 3).
- Desk dibuja solo las sesiones con `project === state.project`, en orden de creación.

- [ ] **Paso 1: tests que fallan** (`xtermRegistry.test.ts`, con `@xterm/xterm` mockeado como en `TerminalView.test.tsx`):
  - `attaching twice reuses the same terminal`: `attachXterm` en el slot 1, `detachXterm`, `attachXterm` en el slot 2: un solo `new Terminal`, un solo `open`, y el `div.terminal-view` está dentro del slot 2.
  - `output while detached is written`: con la sesión desmontada, el fake emite `onData`; el mock de `term.write` lo recibe (Foco 3).
  - `a session that leaves the store is disposed`: `exited(id)` llama `dispose` y `xtermCount()` baja.
  - `TerminalView.test.tsx`: los tests de Shift+Enter y ⌘D siguen pasando contra el handler del registro.
  - `Desk.test.tsx`: `switching project and back keeps the same terminal node` (montar Desk con P1, desmontar, `setProject('P2')`, `setProject('P1')`, montar: mismo nodo `div.terminal-view` de `term-1`); `shows only the current project's sessions`.
- [ ] **Paso 2:** fallan; implementar. `TerminalView` conserva props y `data-testid` (`terminal-<id>`) en el slot.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(proyectos): las xterm sobreviven al cambio de proyecto`.

### Tarea 4: navegar sin cerrar terminales

**Archivos:**
- Modificar: `frontend/src/store/session.tsx`, `store/session.test.tsx`, `store/alerts.ts`, `store/alerts.test.ts`, `shared/components/Alerts.tsx` (`useAlertsRunning`), `shared/components/Palette.tsx` (si salta a sesiones con `terminal.select`), `test/testSession.tsx`, `docs/superpowers/specs/2026-11-08-varios-proyectos-y-sesiones-design.md` (cambio de spec, ver arriba)

**Interfaces:**
- Consume: `setProject`, `closeProject`, `liveTabCount` (tarea 1), `projects.close(workspaceId)` (tarea 2).
- Produce: `alerts.setNavigate(go: (projectKey: string) => void)`, `alerts.setProjectName(nameOf: (projectKey: string) => string | null)`, `revealSession(sessionId: string): void` exportada de `alerts.ts` (decisión 6). `SessionApi` no cambia de forma.

`openProject(id)` y `goHome(text?)`: `terminal.setProject(key)` y `setScreen`, sin `leave`, sin confirmar, sin `projects.close()`. `signOut()`: con `liveTabCount > 0` pide `LeaveDialog`; al confirmar (o sin pestañas) hace lo de hoy. `lost(id)` y `closeProject()`: `terminal.closeProject(id)` + `projects.close(id)` (ese id, nunca el activo) + Home, sin confirmar (como hoy). `onAuthExpired`: `closeAll()` como hoy. `leave()` queda solo para `signOut`.

- [ ] **Paso 1: tests que fallan** (`session.test.tsx`, `alerts.test.ts`):
  - `switching project keeps every terminal`: con una pestaña viva en P1, `openProject('P2')` no abre `LeaveDialog` y `client.terminal.close` y `client.projects.close` no se llaman; `terminal.getState().project === 'P2'`.
  - `going Home keeps every terminal` y `back to the project shows its tabs`.
  - `sign out asks when any project has a live terminal`: pestaña en P1, Home actual; `signOut` muestra `2 terminals are open and will be closed.` con dos pestañas; `Cancel` no cierra; confirmar llama `closeAll`.
  - `closeProject and lost close only that project's terminals and workspace`: `lost('P2')` con pestañas vivas en P1 llama `projects.close('P2')` y no cierra nada de P1.
  - `clicking a notification of another project's agent opens that project and tab` (Foco 1): `client.notifications.emitOpen({kind:'terminal', terminalId})` de una pestaña de P1 con P2 actual llama `go('P1')` y deja `views.P1` con esa pestaña activa en su worktree.
  - `an agent's alert names its own project`: `emitWaiting` de una pestaña de P1 con P2 actual da un cuerpo `P1name · <tab name>`.
  - `a waiting agent in another project still notifies macOS` con la ventana sin foco.
- [ ] **Paso 2:** fallan; implementar. Actualizar en el spec las líneas de "Estado actual" sobre `signOut`/`closeProject` y la viñeta de "Close project".
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(proyectos): cambiar de proyecto o ir a Home no cierra terminales`.

### Tarea 5: avisos de agentes en el selector de proyectos

**Archivos:**
- Modificar: `frontend/src/shared/components/ProjectSwitcher.tsx`, `ProjectSwitcher.test.tsx` (crear si no existe), `frontend/src/index.css`

**Interfaces:**
- Consume: `projectWaiting`, `othersWaiting` (tarea 1), `useWorkspacesWithUnseen` (sin cambios).

Decisión 7 para el aspecto y los aria-label.

- [ ] **Paso 1: tests que fallan:**
  - `a project with a waiting agent shows the agent dot`: fila con aria-label `delfin, agent waiting`; la fila sin agentes no tiene `.tab-waiting`.
  - `both dots`: `delfin, agent waiting, new tasks for you`.
  - `the closed button shows the dot only for other projects` (Foco 1): un agente que espera en el proyecto actual no pone el punto en el botón; uno de otro proyecto sí, y el label del botón termina en `, agent waiting in another project`.
  - `the current project's sidebar does not show another project's agent`: en un test de `WorktreeList`/`Sidebar` con P2 actual y un `waiting` de P1, ninguna fila tiene `.tab-waiting`.
- [ ] **Paso 2:** fallan; implementar. CSS: anillo de `.project-menu .new-dot, .project-switcher-btn .new-dot` sumado al bloque de `index.css:712`, sin duplicar selectores.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(proyectos): punto de agentes por proyecto en el selector`.

### Tarea 6: estado trabajando / esperando de las pestañas de agente

**Archivos:**
- Modificar: `desktop/internal/termsvc/waiting.go`, `termsvc/termsvc.go` (`pump`, `checkWaiting`, evento nuevo), `termsvc/waiting_test.go`, `termsvc/termsvc_test.go` (`sink` captura `state`), `frontend/src/client/types.ts` (`TerminalPort.onState`), `client/bridgeClient.ts` (`terminal:state`), `test/fakeClient.ts` (`emitState`), `store/alerts.ts` (o donde se suscribe `onWaiting`: suscribir `onState` → `terminal.setAgentState`), `shared/components/TerminalTabs.tsx`, `TerminalTabs.test.tsx`, `frontend/src/index.css`, `shared/api.md` (eventos de terminal)
- Crear: `frontend/src/shared/components/AgentState.tsx`

**Interfaces:**
- Produce Go: `type State struct { ID string \`json:"id"\`; State string \`json:"state"\` }`, evento `terminal:state` (decisión 8). En `turn`: `beganWork(now time.Time, minWork time.Duration) bool` (verdadero una vez por turno, marca `probed`) y `quiet(now time.Time, silence time.Duration) bool` (verdadero una vez por período de silencio que sigue a salida nueva); en `session`, `state string` (último emitido).
- Produce TS: `TerminalPort.onState(cb: (e: { id: string; state: 'working' | 'waiting' | '' }) => void): () => void`; `<AgentState state="working" | "waiting" />` (`<span className="agent-state working|waiting" role="img" aria-label="Working"|"Waiting">`).

- [ ] **Paso 1: tests Go que fallan** (decisión 8):
  - `waiting_test.go`: `TestBeganWorkAfterMinWork` (salida a 0.5s del input: falso; a 1.2s: verdadero; otra salida: falso); `TestTypingIsNotWork` (input y eco alternados cada 200ms durante 3s: nunca verdadero); `TestQuietOncePerSilence`.
  - `termsvc_test.go` con `fakeagent`: `TestAgentStartsWaiting` (el agente dibuja y calla, sin input: `state:waiting`, sin `terminal:waiting`); `TestWorkingThenWaiting` (input, el agente escribe durante 1.5s y calla: `working`, luego `state:waiting` y después `terminal:waiting`, en ese orden); `TestInterruptedTurnEndsWorking` (input, salida a 1.2s, input corto, silencio: `state:waiting` sin `terminal:waiting`); `TestLeavingTheAgentClearsState` (el agente termina y queda la shell: `state:''`); `TestShellOutputHasNoState` (nunca hubo agente: ningún `terminal:state`); `TestStateIsEmittedOnlyOnChange`.
- [ ] **Paso 2:** `cd desktop && go test ./internal/termsvc/` falla; implementar; verde.
- [ ] **Paso 3: tests frontend que fallan** (`TerminalTabs.test.tsx`): `an agent tab shows no state until Go reports one`; `emitState working shows Working, waiting shows Waiting, '' shows nothing`; `a shell tab shows no state`; `the unseen dot is shown next to the state`. Implementar. CSS: `.agent-state.working` anillo de 8px con `border-top-color: transparent` que gira (`@keyframes`, quieto con `prefers-reduced-motion`) en `--text-2`; `.agent-state.waiting` círculo de 6px con borde 1.5px en `--text-3`. Va antes del `AgentIcon`; el punto azul de "sin ver" queda donde está.
- [ ] **Paso 4:** `shared/api.md`: `terminal:waiting` y `terminal:state` en la sección de terminal (hoy no están documentados). Suites en verde. Commit `feat(terminales): estado trabajando y esperando de cada agente`.

### Tarea 7: índice de sesiones de Claude Code y Codex

**Archivos:**
- Crear: `desktop/internal/agentsessions/{index.go,claude.go,codex.go,index_test.go,claude_test.go,codex_test.go}`, `agentsessions/testdata/` (fixtures sintéticos: ningún texto copiado de sesiones reales)
- Modificar: `desktop/internal/bridge/bridge.go` (campo `Sessions *agentsessions.Index`, creado en `New` con `HomeDir`), `bridge/sessions.go` (nuevo), `bridge/bridge_test.go` (`TestMethodSetMatchesBridgeApi`), `desktop/internal/shell/bridgeshim.go` (`Methods`), `frontend/src/client/types.ts`, `client/bridgeClient.ts`, `test/fakeClient.ts`, `shared/api.md`

**Interfaces:**
- Produce Go:
  - `type Session struct { ID string \`json:"id"\`; Agent string \`json:"agent"\`; Dir string \`json:"dir"\`; DirExists bool \`json:"dirExists"\`; FirstPrompt string \`json:"firstPrompt"\`; LastReply string \`json:"lastReply"\`; Messages int \`json:"messages"\`; Subagents int \`json:"subagents"\`; Model string \`json:"model"\`; StartedAt time.Time \`json:"startedAt"\`; UpdatedAt time.Time \`json:"updatedAt"\`; ModifiedAt time.Time \`json:"modifiedAt"\` }` (`Agent` = `claude` | `codex`, los ids de `agentcli.Catalog`).
  - `func NewIndex(home string) *Index`; `func (x *Index) List() ([]Session, error)`: todas, orden `UpdatedAt` descendente; solo devuelve error si `home` no se puede leer, nunca por un archivo. Carpetas inexistentes (`~/.codex` sin instalar) dan lista vacía.
  - `func (b *Bridge) AgentSessions() ([]agentsessions.Session, error)`.
- Produce TS: `type AgentSession` con los mismos campos (fechas como string ISO); `AgentSessionPort = { list(): Promise<AgentSession[]> }` en `WorkspaceClient.agentSessions`; el fake guarda `stored: AgentSession[]`.

- [ ] **Paso 1: tests que fallan** (decisión 9):
  - `claude_test.go`: `TestClaudeSession` (fixture con un prompt de comando `<command-name>`, dos prompts, tres respuestas de texto, una línea de `tool_result`, una línea con `isSidechain`: `FirstPrompt` es el primer prompt sin `<`, `LastReply` la última respuesta, `Messages == 5`, `Model` el último, `Dir` el `cwd`); `TestClaudeCountsSubagents` (dos `agent-*.jsonl` en `<id>/subagents/`); `TestClaudeWithoutPromptsIsSkipped`.
  - `codex_test.go`: `TestCodexSession` (`user_message` y `agent_message`, `turn_context.model`); `TestCodexSubagentCountsOnParent` (un archivo con `parent_thread_id` = id del padre: no se lista y el padre dice `Subagents == 1`); `TestCodexExecIsSkipped`.
  - `index_test.go` (Foco 5): `TestBadLinesAreSkipped` (JSON inválido, última línea sin `\n` y cortada, una línea de 5 MB: la sesión se lista); `TestUnchangedFilesAreNotReread` (contador de lecturas en un hook de test: la segunda `List` no lee; después de agregar una línea, sí); `TestMissingFolders` (`home` sin `.claude` ni `.codex`: lista vacía, sin error); `TestDirExistsIsFresh` (borrar la carpeta sin tocar el archivo: la siguiente `List` da `DirExists == false`); `TestNewSubagentCountsWithoutRereadingParent` (Claude y Codex: un subagente nuevo sube `Subagents` aunque el archivo padre no cambió); `TestSortedByLastActivity`; `TestTextsAreCut` (2000 runas).
  - `bridge_test.go`: el método nuevo en la lista ordenada.
- [ ] **Paso 2:** `cd desktop && go test ./internal/agentsessions/ ./internal/bridge/` falla; implementar; verde.
- [ ] **Paso 3:** cliente TS y fake; `shared/api.md`: `agentSessions.list()` (desktop only, lee archivos locales, nunca los escribe ni los manda al server). `npx tsc -b` en verde. Commit `feat(sesiones): índice de sesiones de Claude Code y Codex`.

### Tarea 8: retomar una sesión desde el bridge

**Archivos:**
- Modificar: `desktop/internal/bridge/terminal.go` (`TerminalResume`), `bridge/sessions.go` (`WorkspaceForDir`, `AgentSessionModified`), `bridge/terminal_test.go`, `bridge/sessions_test.go`, `bridge/bridge_test.go`, `shell/bridgeshim.go`, `frontend/src/client/types.ts` (`TerminalPort.resume`), `client/bridgeClient.ts`, `test/fakeClient.ts`, `shared/api.md`

**Interfaces:**
- Produce Go: `func (b *Bridge) TerminalResume(workspaceID, agent, sessionID, dir string, cols, rows int) (termsvc.Info, error)` (decisión 10); errores `cli_missing`, `session_folder_missing`, `bad_session` (agente o id inválido), y los de `TerminalOpen` para fallas del PTY. `func (b *Bridge) WorkspaceForDir(dir string) (string, error)` y `func (b *Bridge) AgentSessionModified(agent, sessionID string) (time.Time, error)` (decisión 10; `Index` suma `Path(agent, id string) (string, bool)` desde su caché).
- Produce TS: `TerminalPort.resume(workspaceId: string, agent: string, sessionId: string, dir: string, cols: number, rows: number): Promise<TerminalInfo>`; `ProjectPort.forDir(dir: string): Promise<string>` (`''` = ninguno); `AgentSessionPort.modified(agent: string, sessionId: string): Promise<string>` (ISO). El fake devuelve `term-N` con `worktree: dir`, registra las llamadas y responde `forDir`/`modified` desde mapas sembrables.

- [ ] **Paso 1: tests que fallan** (`terminal_test.go`, con `terminalBridge(t)` y su detector falso):
  - `TestResumeClaudeTypesTheCommand`: la entrada recibida es `claude --resume abc-123\r`, el `cwd` del shell es `dir`, `Info.Worktree == dir`, título `Claude Code`.
  - `TestResumeCodex`: `codex resume <id>\r` (con `codex` instalado en el detector falso).
  - `TestResumeInAnotherWorkspace`: con B activo, `TerminalResume(A, ...)` en un worktree de A abre ahí (Foco 4).
  - `TestResumeClaudeFolderMissing`: `session_folder_missing`, ningún PTY abierto.
  - `TestResumeCodexFolderMissing`: abre en el clon de A y la primera `terminal:data` es `Folder <dir> no longer exists · Resumed in <clone>` (Foco 4).
  - `TestResumeNotInstalled`: `cli_missing`; `TestResumeBadID` (`a;rm`): `bad_session`.
  - `TestResumedTerminalScansItsWorkspacePushes`: con B activo, un push en A y el exit de la terminal retomada en A genera el `git.push` en A.
  - `sessions_test.go`: `TestWorkspaceForDirFindsClonesAndWorktrees` (el clon, un worktree de teamup y uno suelto creado con `git worktree add` fuera de `<clon>.worktrees` dan A; uno de B da B; una carpeta ajena da `''`); `TestWorkspaceForDirDeletedWorktree` (`<clonA>.worktrees/gone` sin existir da A); `TestAgentSessionModifiedReadsTheFile` (tocar el archivo después de `List` cambia el resultado).
- [ ] **Paso 2:** fallan; implementar; `go test ./...` verde.
- [ ] **Paso 3:** cliente TS, fake y `shared/api.md` (`terminal.resume`, sus errores). `npx tsc -b` en verde. Commit `feat(sesiones): retomar una sesión de agente en una terminal`.

### Tarea 9: pestaña Sessions del panel derecho

**Archivos:**
- Crear: `frontend/src/store/agentSessions.ts`, `store/agentSessions.test.ts`, `frontend/src/lib/sessionScope.ts`, `lib/sessionScope.test.ts`, `frontend/src/shared/components/{SessionsPanel,SessionRow}.tsx`, `shared/components/SessionsPanel.test.tsx`
- Modificar: `lib/rightPanelPref.ts` (`RightTab`, validación de `loadRightTab`), `shared/components/RightPanel.tsx`, `shared/components/RightPanel.test.tsx` (o el test que lo cubra), `shared/components/ui.tsx` (`icons.history` si falta), `frontend/src/index.css`

**Interfaces:**
- Consume: `client.agentSessions.list()` (tarea 7), `agentState` (tarea 1), `AgentState` (tarea 6), `AgentIcon`.
- Produce:
  - `store/agentSessions.ts`: `agentSessions.load(): Promise<void>`, `useAgentSessions<T>(select: (s: { status: 'idle' | 'loading' | 'ready' | 'error'; list: AgentSession[]; error: string | null }) => T): T`, `agentSessions.start()` (una vez, desde `useAlertsRunning`): cuando sale del store una pestaña con `cli !== ''` y `status !== 'idle'`, recarga.
  - `lib/sessionScope.ts`: `type Scope = 'worktree' | 'project' | 'all'`; `inScope(list, scope, ctx: { worktree: string; clone: string; known: string[] }): AgentSession[]` (Project = carpeta en `known`, igual al clon o que empieza con `<clone>.worktrees/`); `search(list, q): AgentSession[]` (sin mayúsculas, en `firstPrompt` y `lastReply`); `groupByDir(list): { dir: string; name: string; sessions: AgentSession[] }[]` (`name` = último segmento; orden por la sesión más reciente de cada grupo); `resumeCommand(s): string` = `cd '<dir>' && claude --resume <id>` o `codex resume <id>` (comillas simples escapadas en `dir`).
  - `<SessionsPanel />` y `<SessionRow session tabId? state? onOpen />`.

Decisión 12 para el lugar en el panel, la página y el contador. `SessionsPanel` llama `agentSessions.load()` al montarse (abrir la pestaña). El contexto del alcance sale del store de terminales: `worktree = activeWorktree(s)`, `known = s.known`, `clone = s.known[0]` (el principal va primero); sin `known` o con `Other terminals` no hay worktree. Alcance con un control segmentado (`.segmented`, como `right-tabs`), buscador `input type=search` con placeholder `Search sessions`, botón `Refresh` (ícono, `title="Refresh"`), contador, grupos con encabezado `name` + ruta (`.mute`) en Project y All, `Show more`, `No sessions` sin filas. Fila (una línea de título + una de pedazo de respuesta + metadatos en `.mute`): `AgentIcon`, `AgentState` si la sesión tiene pestaña, `<n> messages`, `<n> subagents` si hay, `relativeTime(updatedAt)`, `model`. Chevron (`aria-expanded`) despliega primer mensaje y respuesta completos, carpeta e id. Menú `…` con `MenuButton`: `Resume`, `Copy session ID`, `Copy resume command` (las acciones de abrir se conectan en la tarea 10; acá `Copy` ya funciona con `navigator.clipboard.writeText`).

- [ ] **Paso 1: tests que fallan:**
  - `sessionScope.test.ts`: `worktree scope`, `project scope includes the clone and its worktrees, also deleted ones`, `all groups by folder`, `search matches first and last message`, `resumeCommand quotes the folder`.
  - `agentSessions.test.ts`: `load fills the list`; `an agent tab ending reloads a loaded list`; `a shell tab ending does not`.
  - `SessionsPanel.test.tsx`: `opening the tab loads the sessions`; `opens on Worktree`; `without a clone opens on All and disables Worktree and Project`; `Other terminals selected opens on All`; `does not ask to link a folder`; `shows 50 and Show more adds 50`; `counts "3 of 12 sessions"` con un filtro; `a row shows messages, subagents, time and model` y `1 message` / `1 subagent` en singular; `expanding shows the full texts, folder and id`; `Copy session ID writes the id`; `Refresh reloads`.
  - `RightPanel` test: `the Sessions tab is remembered` (`teamup.rightTab = 'sessions'` vuelve en Sessions).
- [ ] **Paso 2:** fallan; implementar.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(sesiones): pestaña Sessions en el panel derecho`.

### Tarea 10: retomar desde Sessions y estado en vivo

**Archivos:**
- Crear: `frontend/src/lib/sessionMatch.ts`, `lib/sessionMatch.test.ts`
- Modificar: `store/agentSessions.ts` (`open`), `store/agentSessions.test.ts`, `shared/components/{SessionsPanel,SessionRow}.tsx`, `SessionsPanel.test.tsx`

**Interfaces:**
- Consume: `terminal.resume`, `projects.forDir`, `agentSessions.modified` (tarea 8), `terminal.addTab` (tarea 1), `revealSession` y `setNavigate` (tarea 4), `client.terminal.clis()`.
- Produce:
  - `matchSessions(tabs: TerminalTab[], sessions: AgentSession[]): Record<string, string>` (id de sesión → id de pestaña; decisión 11), pura; el panel la recalcula con `useMemo` sobre `tabs` y la lista, sin guardar nada en el store.
  - `agentSessions.open(s: AgentSession): Promise<'opened' | 'revealed' | 'confirm' | 'blocked'>` y `agentSessions.openConfirmed(s)`.

Flujo de `open`: con pestaña asociada → `revealSession(tabId)` (`revealed`). Sin pestaña: CLI no instalado → `blocked` (la fila ya dice `<Agent name> not installed`, deshabilitada); Claude Code con `dirExists === false` → `blocked` (`Folder deleted`); `agentSessions.modified(agent, id)` (fecha del archivo leída en ese momento, no la de la lista) hace menos de 60 s → `confirm` (el panel abre `ConfirmDialog` con el texto de la confirmación y `Resume` llama `openConfirmed`). `openConfirmed`: proyecto = `await client.projects.forDir(dir)` o, si da `''`, el actual; `terminal.resume(proyecto, agent, id, dir, 80, 24)`; `terminal.addTab(info, proyecto, { session: id })`; si el proyecto no es el actual, `go(proyecto)`. Errores del bridge se muestran como el error de terminal de hoy (`terminal.error`).

- [ ] **Paso 1: tests que fallan:**
  - `sessionMatch.test.ts`: `a resumed tab is matched by construction`; `an agent tab is matched to the session that started in its folder after it opened`; `a new session in the same tab replaces the old one` (`/clear`: S2 empieza después de S1 en la misma carpeta; la pestaña pasa a S2 y S1 queda sin pestaña); `two tabs of the same agent in one folder match nothing`; `an earlier session does not match`; `a shell tab never matches`.
  - `agentSessions.test.ts`: `a loose worktree of another project resumes there` (`forDir` sembrado); `an open session reveals its tab, also in another project` (llama `go('P1')`); `resuming in a worktree of the current project opens there`; `resuming a folder of another project switches to it without closing anything` (`client.terminal.close` no se llama; Foco 4); `a folder of no project goes to Other terminals of the current project`; `a deleted Claude Code folder is blocked`; `a deleted Codex folder resumes in the project` (el fake recibe el `dir` original); `a missing CLI is blocked`; `a session changed in the last minute asks first` (la lista dice hace 10 min y `modified` dice hace 20 s: pregunta); `a session open in a teamup tab never asks`.
  - `SessionsPanel.test.tsx`: `an open session shows its tab's state` (`Working` tras `emitState`); `a closed session shows no state`; `Folder deleted and Codex not installed rows do not open`; `confirming Resume opens the tab`; menú `Resume` hace lo mismo que el clic.
- [ ] **Paso 2:** fallan; implementar.
- [ ] **Paso 3:** `npx tsc -b && npx vitest run` en verde. Commit `feat(sesiones): retomar sesiones y estado en vivo en Sessions`.

### Tarea 11: capturas, suites y cierre

**Archivos:**
- Modificar: `AGENTS.md` (Desktop: worktree seleccionado por proyecto; terminales que sobreviven al cambio de proyecto; `agentSessions` lee `~/.claude/projects` y `~/.codex/sessions` en solo lectura), `docs/PENDIENTES.md` (o el archivo de pendientes que use el repo) con la prueba manual

- [ ] **Paso 1:** `cd desktop && go test ./...` y `cd frontend && npx tsc -b && npx vitest run` en verde (vitest es sensible a carga: si falla por timeout, repetir el archivo solo antes de concluir).
- [ ] **Paso 2: capturas** con `desktop/scripts/build-frontend.sh` y la app real en `:8788`, tema claro y oscuro, ventana chica y grande: selector abierto con los dos puntos, botón cerrado con punto, barra con una pestaña `Working` y una `Waiting`, Sessions en los tres alcances, una fila desplegada, el menú `…`, el diálogo de confirmación y una fila `Folder deleted`. Revisar la cascada de CSS de `.new-dot` en Home (no cambia) y en el selector (anillo).
- [ ] **Paso 3: prueba manual** (anotarla en pendientes si no se puede hacer ahora): dos proyectos con un agente cada uno; cambiar entre ellos y a Home con los agentes trabajando; al volver, mismo worktree, pestaña y salida; esperar el aviso de uno desde el otro; clic en la notificación de macOS en la copia instalada (`scripts/local/install.sh`); retomar una sesión de Claude Code y una de Codex desde Sessions en All.
- [ ] **Paso 4:** commit `docs(proyectos): AGENTS.md y prueba manual`. Reinstalar la copia de uso diario con `scripts/local/install.sh` (con la app cerrada) y relanzar el desktop de desarrollo.

# Shell único: un sidebar, panel derecho Files/Git y componentes compartidos

Spec de feature que sigue al rediseño R1. Corrige el shell que dejó el R1 (barra superior,
sidebar fijo, dos columnas en Team y Project) y adelanta el R3 de `docs/PENDIENTES.md`
(explorer y git en el panel derecho). Es solo frontend:
[`shared/api.md`](../../../shared/api.md) y [`shared/entities.md`](../../../shared/entities.md)
no cambian.

## Contexto

- **Barra superior.** `App.tsx` dibuja un `<header className="titlebar">` con tres círculos
  falsos (`.lights`, no hacen nada), la ruta (`.crumbs`), el punto de conexión
  (`.connection-dot`) y el toggle del panel derecho. La ventana de Wails ya tiene el marco
  nativo de macOS con sus botones reales (`desktop/cmd/teamup/main.go`, sin `Frameless`).
- **Riel.** `components/Rail.tsx`: Desk, Overview, Tasks, Project, Team, Activity y Settings.
- **Sidebar.** `components/Sidebar.tsx` muestra siempre lo mismo, sea cual sea la vista:
  ProjectSwitcher, Search, terminales (`TerminalSection`, si el layout es `sidebar`),
  "Repository" (rama → abre Project, PRs) y "Connected" (integraciones de demo).
- **Dos columnas.** Team (`views/Team.tsx`) tiene su propia columna `.team-list` con
  `ChannelList` (encabezado "Channels"), People y Agents, al lado del sidebar. Project
  (`views/Project.tsx`) tiene su propia columna con el árbol, Refresh, Relink, branch,
  Pull/Push, Changes y Deleted, y el visor de archivo al lado. Settings tiene su propia nav
  (`.settings-nav`) con la sección en estado local.
- **Activity.** `views/Activity.tsx` lista los eventos de trabajo (`entities.events`, derivados
  de las ops en `domain/apply.ts`, filtrados con `isWorkEvent`). Overview repite la lista en
  "Live activity".
- **Panel derecho.** `components/ContextPanel.tsx` es un `<aside>` vacío; se abre y cierra con
  el botón de la barra (`lib/panelPref.ts`).
- **⌘K.** `components/Palette.tsx` tiene acciones (Create task, Assign, Start agent, Message
  teammate, Open PR, View activity, New group, Switch project), canales, archivos, tareas y
  "New terminal: …" por CLI.
- **Componentes.** Están en `frontend/src/components/`, pero varias vistas definen componentes
  propios adentro (`TaskRow` en Tasks, `ActivityRow` en Activity, `ChannelList`/`ChannelPanel`
  en Channels, el árbol en Project, los bloques de Settings, etc.).

## Objetivo

Al terminar:

1. No hay barra superior. La app empieza en las columnas; la ventana conserva el marco nativo.
2. El riel tiene Desk, Overview, Tasks, Team; abajo Panel y Settings. No existen las vistas
   Project ni Activity.
3. Hay un solo `Sidebar`, cuyo contenido depende de la vista. Ninguna vista tiene una columna
   de navegación propia.
4. El panel derecho tiene dos pestañas, Files y Git, con todo lo que hacía Project.
5. Un archivo se abre en el centro, con su nombre y una ×.
6. Lo que hace el equipo llega como notificaciones que se van solas; no hay lista de actividad.
7. ⌘K tiene tres comandos: Open terminal, Create task, Send message.
8. Todos los componentes viven en `frontend/src/shared/components/`. Las vistas solo componen.

## Diseño

### Layout

```
┌────┬──────────────┬─────────────────────────────┬──────────────────┐
│riel│ sidebar      │ centro                      │ panel derecho    │
│    │ (según vista)│ (vista, o archivo abierto)  │ [Files] [Git]    │
└────┴──────────────┴─────────────────────────────┴──────────────────┘
```

- **Sin barra superior.** Se borran el `header.titlebar`, `.lights`, `.crumbs`,
  `.connection-dot` y su CSS. `App` renderiza directamente `.body` (riel, sidebar, centro,
  panel) y los overlays.
- **Conexión.** `ConnectionNotice`: con `connection` distinto de `live` muestra abajo al
  centro una línea discreta ("Reconnecting…", "Offline", "Syncing…", "Connection error") con
  `role="status"`. Con `live` no renderiza nada. Desaparece sola al volver a `live`.
- **Riel.** Vistas en este orden: Desk (`terminal`), Overview, Tasks, Team. Abajo, separado:
  Panel (abre y cierra el panel derecho; `aria-pressed`) y Settings. El badge de no leídos va
  en Team y el punto de terminales vivas en Desk, como hoy.
- **Sidebar abierto/cerrado.** Click en el ícono de la vista actual alterna el sidebar
  (`lib/sidebarPref.ts`, como hoy). Click en otra vista la abre sin tocar el estado del
  sidebar. El botón de colapsar del sidebar se queda; el de expandir (que estaba en la barra)
  desaparece.
- **Panel derecho abierto/cerrado.** El botón Panel del riel, persistido con
  `lib/panelPref.ts` como hoy.
- **Ctrl+`** sigue igual (Desk y vuelta a la vista anterior).
- **Tipo `View`.** Queda `'terminal' | 'overview' | 'tasks' | 'team' | 'settings'`. Toda
  referencia a `'project'` y `'activity'` se borra (palette, store, sidebar, tests).

### Sidebar

Un solo componente `Sidebar({ view, onCollapse })`. Arriba, en todas las vistas que lo tienen:
`ProjectSwitcher`, botón de colapsar y Search (⌘K). Debajo, el contenido de la vista:

| Vista | Contenido |
|---|---|
| Desk | `TerminalList` (la lista de terminales con `+`, lo que hoy es `TerminalSection`) si el layout de terminal es `sidebar`; con layout `tabs`, nada debajo de Search. |
| Overview | Sin sidebar: la columna no se renderiza y Overview usa todo el ancho. |
| Tasks | `TaskList`: tareas agrupadas por estado (Backlog, In progress, Review, Completed), con encabezado y conteo por grupo. Click abre la tarea en el centro (`openTask`). La tarea abierta queda marcada. |
| Team | `TeamList`: Groups (lo que hoy es "Channels": General y grupos, con `+` para New group y badges de no leídos), People (con presencia y rol o actividad) y Agents. Click abre la conversación o la persona en el centro. |
| Settings | `SettingsNav`: las secciones App (Personalization, Account) y del proyecto (General, Members, Invitations si es admin, Danger zone si es owner). |

- Se borran "Repository" y "Connected".
- La sección elegida de Settings pasa al estado de UI del workspace (`settingsSection`), para
  que `SettingsNav` en el sidebar y `Settings` en el centro la compartan. Abre en
  Personalization, como hoy.
- **Centro de Team.** Muestra solo `ChannelPanel` (conversación del grupo) o la persona
  elegida; ya no tiene `.team-list`. Sin nada elegido, abre General.
- **Centro de Tasks.** Con una tarea abierta, `TaskDetail`. Sin tarea, la lista actual con
  filtros y "New task", sin cambios (el rediseño de Tasks sigue siendo R2).

### Panel derecho

`RightPanel` con dos pestañas, **Files** y **Git** (`role="tablist"`). La última pestaña
elegida se guarda en este equipo (`localStorage`, con try/catch y Files por defecto).

Si el proyecto no tiene carpeta vinculada, las dos pestañas muestran `LinkRepo` (Link folder /
Clone), como hoy en Project. Relink lo vuelve a mostrar con Cancel.

**Files**

- Arriba: Refresh y Relink folder.
- `FileTree`: el árbol del repo (`git.tree`), virtualizado como hoy. Carpetas desplegables
  (cerradas por defecto salvo la raíz), guías de indentación por nivel y, a la derecha de
  cada archivo, la letra de estado de git: `M` modificado, `A` agregado (incluye los sin
  trackear, que `GitChange` ya reporta como `added`), `D` borrado, cada una con su color de
  token. Una carpeta con cambios adentro muestra un punto.
- Los archivos borrados en la copia de trabajo aparecen en el árbol, tachados, con `D` (hoy
  van en una lista "Deleted" aparte).
- Click en un archivo lo abre en el centro.
- Estados de carga y error del árbol, como hoy en Project.

**Git**

- Arriba: `GitErrorBanner` si hay error, `BranchPicker`, y `SyncControls` (Pull y Push con
  ahead/behind), como hoy.
- `ChangesPanel`: archivos con cambios, checkbox, mensaje y Commit, como hoy. Click en un
  archivo lo abre en el centro con su diff.
- Pull requests: los PRs no mergeados del workspace; click hace `openPr`, como hoy en el
  sidebar. Sin PRs, la sección no aparece.
- No se agregan acciones nuevas (crear PR, stash, etc.).

### Archivo en el centro

- `openFile(path)` deja de cambiar la vista a Project: pone el archivo abierto en la UI
  (`filePath`, `focus: file`) y el centro muestra `FileView` en lugar de la vista actual.
- `FileView`: encabezado con el nombre y la ruta y una × (`aria-label="Close file"`); debajo,
  el contenido de solo lectura con el diff actual si tiene cambios (lo que hoy muestra el
  visor de Project, con PR, nota del agente y acciones). Estados de carga y error como hoy.
- La × cierra el archivo y vuelve a la vista que estaba debajo. Elegir una vista en el riel
  (o Ctrl+`) también lo cierra.
- Desk sigue montado debajo (oculto), así las terminales no se pierden.

### Notificaciones

`Notifications` reemplaza a Activity:

- **Qué entra.** Un evento de trabajo (`isWorkEvent`) nuevo cuyo `actorId` no es el usuario
  actual. "Nuevo" es: su id no estaba en los eventos cuando cargó el proyecto, y su `at` tiene
  menos de 2 minutos (así una reconexión o un resync no trae una avalancha vieja). Los
  mensajes y los hilos no notifican (ya tienen badges en Team).
- **Cómo se ven.** Toasts abajo a la derecha, con presencia del actor y el texto del evento
  ("Ana completed #12 Login"). Máximo 3 visibles; uno nuevo desplaza al más viejo. Cada uno
  se va solo a los 5 segundos o con su ×. Sin historial.
- **Click.** Con archivo, `openFile`; con tarea, `openTask`; si no, `openMember` del actor. El
  toast se cierra.
- **Dónde.** En toda vista del proyecto. En Home (sin proyecto) no hay eventos, así que no
  aparecen.
- Los toasts existentes de la app (`toast(...)`) siguen como están.

### ⌘K

`Palette` queda con tres comandos, en este orden, filtrables por texto:

1. **Open terminal:** abre una shell (`terminal.openTab('')`) y Desk pasa al frente (por el
   `reveal` del store).
2. **Create task:** abre el formulario de tarea completo: título (obligatorio), descripción,
   estado (Backlog por defecto), asignados (personas y agentes, varios) y checklist (agregar y
   quitar ítems). Create emite las ops existentes de `shared/api.md` (`task.create` con
   `title`, `description`, `status` y `assigneeIds`; `checklist.add` por cada ítem, con su
   `position`) y abre la tarea en el centro. Sin título, Create no hace nada.
3. **Send message:** elegir destino (personas que no son uno mismo, y grupos). Al elegir, lleva
   a Team con esa conversación abierta y el composer enfocado.

Se borran del palette: buscar archivos y tareas, ir a canales, Switch project, Assign
person/agent, Start agent, Open PR, View activity, New group y los "New terminal: <CLI>". Los
prompts que quedan sin uso en `Overlays` se borran.

### Componentes compartidos

- Carpeta nueva `frontend/src/shared/components/`. Todo `frontend/src/components/` se mueve
  ahí con sus tests, y `components/` deja de existir.
- `frontend/src/views/` queda solo con páginas: `Desk`, `Overview`, `Tasks`, `TaskDetail`,
  `Team`, `Settings`, `Home` y `FileView`. Una página no define componentes adentro: sus
  partes son componentes de `shared/components`. Se mudan, entre otros, `TaskRow` (Tasks),
  `ChannelList` y `ChannelPanel` (Channels), la fila de persona y la sesión de Team,
  `CodeLines`, `Conversation`, `LinkRepo`, los bloques de Settings y el árbol de Project.
- Se borran `views/Project.tsx`, `views/Activity.tsx`, `views/Channels.tsx` (sus partes pasan a
  shared), `components/ContextPanel.tsx` (lo reemplaza `RightPanel`) y "Live activity" de
  Overview.
- Componentes nuevos: `Sidebar` (reescrito), `TerminalList`, `TaskList`, `TeamList`,
  `SettingsNav`, `RightPanel`, `FileTree`, `GitPanel`, `Notifications`, `ConnectionNotice` y
  el formulario `CreateTaskDialog`.
- `memo` en `App` se mantiene para los componentes que hoy lo tienen.

## Errores y bordes

- Sin carpeta vinculada: Files y Git muestran `LinkRepo`; el resto de la app funciona.
- Un archivo abierto que deja de existir (refresh o pull): `FileView` muestra el error como
  hoy, con la ×.
- Notificación de un actor que ya no está en el proyecto: se muestra sin presencia; si el
  evento no tiene archivo ni tarea, el click solo la cierra.
- `localStorage` que falla: pestaña Files, panel y sidebar abiertos por defecto.
- Ventana angosta: el bloque responsive actual se mantiene; el panel derecho se oculta antes
  que el sidebar.

## Tests

Vitest + Testing Library, como el resto. Se mueven los tests existentes con sus componentes y
se ajustan las rutas. Nuevos o cambiados:

- No hay `titlebar`, `.lights` ni `.crumbs` en el DOM; con `connection` `offline` aparece
  "Offline" y con `live` no aparece nada.
- El riel no tiene Project ni Activity; Panel alterna el panel derecho; click en la vista
  actual alterna el sidebar.
- El sidebar cambia de contenido por vista (Desk, Tasks, Team, Settings) y no se renderiza en
  Overview; Team no tiene `.team-list`.
- Files: carpetas desplegables, letras de estado, borrados tachados, click abre `FileView`.
- Git: branch, Pull/Push, Changes y Commit funcionan desde la pestaña (los tests de Project
  se portan aquí); la pestaña elegida se recuerda.
- `FileView`: la × vuelve a la vista anterior; cambiar de vista lo cierra; las terminales
  siguen vivas.
- Notificaciones: entran eventos nuevos de otros; no entran los propios, los de mensajes ni
  los viejos; máximo 3; se van a los 5 s; click abre la tarea.
- ⌘K: exactamente tres comandos en orden; Open terminal abre una shell; Create task emite las
  ops con descripción, asignados y checklist; Send message abre la conversación en Team.
- Ninguna página en `views/` declara un componente además del que exporta (test que lee los
  archivos de `views/` y falla si encuentra más de un `function` con nombre en mayúscula o un
  `memo(` / `forwardRef(`).
- `contrast.test.ts` sigue pasando.

Al terminar: rebuild del frontend y relanzar el desktop.

## Fuera de alcance

- Rediseño de Tasks (árbol, List/Board, prioridad, etiquetas): sigue siendo R2.
- Nuevas acciones de git (crear PR, stash, discard) y `•••` por fila en el explorer.
- Edición de archivos: el visor sigue siendo de solo lectura.
- Más comandos en ⌘K.
- Rediseño visual de Overview, Team y Home más allá de lo que pide este spec (R4).
- Cambios de server, desktop (Go) o de `shared/`.

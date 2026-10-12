# R2 · Tasks: árbol, List/Board, prioridad, etiquetas y fecha límite

Spec de feature que sigue al shell único. Es el R2 de `docs/PENDIENTES.md`: el sidebar de
Tasks pasa a ser un árbol, el centro tiene List y Board (kanban con drag & drop) y las tareas
suman prioridad, etiquetas (catálogo por proyecto) y fecha límite. Toca
[`shared/entities.md`](../../../shared/entities.md), [`shared/api.md`](../../../shared/api.md),
el server (migración, `memstore`, `pgstore`, ops) y el frontend. El desktop no cambia: guarda
el snapshot como JSON (`snapshots.body`) y las ops tal cual.

## Contexto

- **Sidebar.** `shared/components/TaskList.tsx` agrupa las tareas por estado en `SideSection`
  (Backlog, In progress, Review, Completed) con conteo; cada fila es `#seq` + título; click
  hace `openTask` y la tarea abierta queda marcada.
- **Centro.** `views/Tasks.tsx`: con `taskId`, `TaskDetail`; sin tarea, encabezado "Tasks",
  botón "New task", tabs de filtro por estado (`taskFilter` en el estado de UI) y filas
  `TaskRow`.
- **Detalle.** `views/TaskDetail.tsx`: título editable, pills de estado y rama, PR,
  descripción, Participants, Checklist y Files.
- **Crear.** `CreateTaskDialog` (⌘K → Create task y "New task"): título, descripción, estado,
  asignados y checklist; emite `task.create` y `checklist.add`.
- **Datos.** `tasks` no tiene prioridad, etiquetas ni fecha límite. Las ops de tarea están en
  `server/internal/ops/task.go`; los eventos se derivan en `ops/events.go` (solo `task.update`
  con `status` o `title` genera evento).
- **Permisos.** Toda op exige `Role.CanWrite()`; algunas validan más (por ejemplo
  `thread.transfer`, solo el owner del grupo). Un error de validación responde `bad_request`
  y uno de permisos `forbidden`.

## Objetivo

Al terminar:

1. Una tarea tiene prioridad (`none`, `low`, `medium`, `high`, `urgent`), etiquetas del
   catálogo del proyecto y fecha límite opcional; se editan en `TaskDetail` y al crearla.
2. El proyecto tiene un catálogo de etiquetas (nombre y color). Cualquiera que puede escribir
   crea etiquetas escribiéndolas en una tarea; renombrar, cambiar el color y borrar es de
   admins y owners, en Settings → Labels.
3. El sidebar de Tasks es un árbol por estado, con prioridad y fecha en cada fila.
4. El centro de Tasks tiene List y Board, Search, filtros Status, Label y Assignee, y Sort.
5. En Board, arrastrar una tarjeta a otra columna cambia su estado.

## Diseño

### Datos

**Enum nuevo** en `shared/entities.md`: `TaskPriority` = `none`, `low`, `medium`, `high`,
`urgent`.

**`tasks`** suma:

| Column | Type | Notes |
| --- | --- | --- |
| `priority` | text not null default `'none'` | `TaskPriority` |
| `due_date` | date null | solo fecha, sin hora ni zona |

**`labels`** (nueva, sección Tasks de `entities.md`):

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk -> workspaces.id | cascade |
| `name` | text not null | recortado, 1-40 caracteres |
| `color` | text not null | `LabelColor` |
| `created_by` | text not null | actor id |
| `created_at` | timestamptz | |

Constraints: `unique (workspace_id, lower(name))`.

**Enum nuevo** `LabelColor` = `gray`, `red`, `orange`, `yellow`, `green`, `blue`, `purple`,
`pink`. No se acepta hex libre: cada color es un token del tema con contraste validado.

**`task_labels`** (nueva): primary key `(task_id, label_id)`, `task_id` fk -> tasks.id
cascade, `label_id` fk -> labels.id cascade, `created_at`. `index (label_id)`.

**Migración** `server/migrations/00008_task_labels.sql` con las dos columnas y las dos tablas.

### Ops

Cambios en la tabla de ops de `shared/api.md`:

| Op | Entity | Payload | Permiso |
| --- | --- | --- | --- |
| `task.create` | task | suma `priority?`, `dueDate?`, `labelIds?` | escribir |
| `task.update` | task | suma `priority`, `dueDate` (`""` la borra) | escribir |
| `label.create` | label | `name`, `color?` | escribir |
| `label.update` | label | `name?`, `color?` | project admin |
| `label.delete` | label | none (la saca de todas las tareas) | project admin |
| `task.label.add` / `task.label.remove` | task | `labelId` | escribir |

- **Validación** (`bad_request`): `priority` fuera del enum; `dueDate` que no es
  `YYYY-MM-DD` válida (salvo `""` en `task.update`); `name` vacío o de más de 40 caracteres;
  `name` que ya existe en el proyecto sin distinguir mayúsculas (crear o renombrar); `color`
  fuera del enum; `labelId` que no existe o es de otro proyecto; `task.label.add` de una
  etiqueta ya puesta y `task.label.remove` de una que no está.
- **`color` por defecto** en `label.create`: el color en la posición
  `cantidad de etiquetas del proyecto % 8` del enum.
- **Project admin** es `owner` o `admin` en `workspace_memberships`, como en la API REST.
  Un member que manda `label.update` o `label.delete` recibe `forbidden`.
- **`label.delete`** borra la fila; el cascade borra sus `task_labels`. Los clientes sacan
  el id de todas las tareas al aplicarla.
- **Snapshot** suma `"labels": [...]` y `"taskLabels": [...]`.
- **Eventos:** ninguno nuevo. Prioridad, fecha y etiquetas no generan evento ni
  notificación; mover una tarea en el Board ya genera "moved “X” to Review".

**Store.** `store.Tx` suma `GetLabel`, `LabelByName` (sin distinguir mayúsculas),
`CountLabels`, `PutLabel`, `DeleteLabel`, `PutTaskLabel`, `DeleteTaskLabel` y
`GetTaskLabel`, en `memstore` y `pgstore`, cubiertos por `storetest`. `PutTask` guarda
`priority` y `due_date`.

### Dominio del frontend

- `types.ts`: `TaskPriority`, `LabelColor`, `Label = { id; name; color }`. `Task` suma
  `priority`, `dueDate?: string` (`YYYY-MM-DD`) y `labelIds: string[]`. `Workspace` suma
  `labels: Label[]`; el índice suma `labelsById`.
- `snapshot.ts` lee `labels` y `taskLabels`; una tarea sin `priority` en el snapshot queda en
  `none`.
- `apply.ts` aplica las ops nuevas y los campos nuevos de `task.create` y `task.update`, de
  forma optimista como el resto (y revierte igual si el server rechaza).
- Acciones nuevas del store: `set-task-priority`, `set-task-due`, `add-task-label`,
  `remove-task-label`, `create-label`, `update-label`, `delete-label`. `add-task-label` con un
  nombre que no está en el catálogo (comparado sin mayúsculas, recortado) emite primero
  `label.create` y después `task.label.add` en el mismo lote; si ya existe, usa esa.
- La acción `create-task` suma `priority?`, `dueDate?` y `labels?` (nombres); emite antes los
  `label.create` de los nombres nuevos y manda sus ids en `labelIds`.

### Edición

**`TaskDetail`**, en la fila de pills al lado del estado y la rama:

- **Priority:** `PriorityPill` con un menú de los 5 niveles. En `none` dice "Priority" en
  tono apagado.
- **Due:** `DuePill` con `<input type="date">` y una × que la borra. Vencida y sin
  completar, en `--danger`.
- **Labels:** un `LabelChip` por etiqueta, con × para sacarla, y un `+` que abre
  `LabelPicker`: buscar en el catálogo, marcar y desmarcar, y "Create “x”" cuando el texto no
  coincide con ninguna.

**`CreateTaskDialog`** suma Priority (select, `none` por defecto), Due (date) y Labels
(`LabelPicker`). Acepta un `status` inicial, que usan el `+` del árbol y del Board.

**Settings → Labels**: sección nueva del proyecto en `SettingsNav`, visible para todos los
miembros, después de General.

- Lista: punto de color, nombre y cantidad de tareas. "New label" crea una.
- Project admin: renombrar en línea, elegir color (los 8 tokens) y Delete con
  `ConfirmDialog` ("Remove “Backend” from 12 tasks?").
- Los demás la ven de solo lectura, sin esos controles.

### Sidebar: árbol de tareas

`TaskList` pasa a ser un árbol con el lenguaje visual de `FileTree`:

- Grupos Backlog, In progress, Review y Completed, desplegables, con conteo. Completed
  arranca cerrado. El estado de cada grupo se guarda en `localStorage` (try/catch).
- Fila: guía de indentación, punto de prioridad (salvo `none`), `#seq` y título; a la
  derecha la fecha límite corta ("Jul 2", en `--danger` si está vencida) o, sin fecha, el
  checklist hecho/total (sin checklist, nada).
- `+` en el encabezado del grupo abre `CreateTaskDialog` con ese estado.
- El árbol aplica Search y los filtros Label y Assignee del centro (el filtro Status no
  oculta grupos del árbol).
- Click hace `openTask`; la tarea abierta queda marcada, como hoy.

### Centro: List y Board

Sin tarea abierta, `Tasks` muestra:

- **Encabezado:** "Tasks" grande y debajo los tabs **List / Board** (`role="tablist"`). El
  tab elegido se guarda en `localStorage` (List por defecto).
- **Barra:** Search (título, `#seq` y descripción), **Status** (All o un estado),
  **Label** (varias; pasa la tarea que tiene alguna), **Assignee** (Anyone, Me, Unassigned o
  una persona o agente), **Sort** (Updated, Priority, Due date, Number) y **New task**.
- Filtros y Sort viven en el estado de UI (`taskView`, `taskQuery`) y se guardan en
  `localStorage`. Reemplazan `taskFilter` y los tabs de filtro de hoy. Elegir un filtro no
  cierra nada (no hay tarea abierta en esta pantalla).
- **Sort:** Updated (más reciente primero), Priority (`urgent` → `none`, después Updated),
  Due date (las que tienen fecha, la más cercana primero; después las sin fecha), Number
  (`seq` descendente).

**List:** una `TaskRow` por tarea, en una línea: punto de prioridad, `#seq`, título, hasta 3
`LabelChip` y "+N", avatares de asignados, fecha límite, checklist hecho/total y estado.

**Board:**

- Cuatro columnas en orden de estado, cada una con nombre, conteo y `+` (abre
  `CreateTaskDialog` con ese estado). Con el filtro Status en un estado, solo esa columna.
- `TaskCard`: chip de prioridad (salvo `none`), chips de etiquetas, título, descripción
  recortada a 2 líneas, avatares de asignados, fecha límite y checklist hecho/total. Click
  hace `openTask`.
- **Drag & drop** con la API HTML5 nativa, sin dependencias nuevas. Soltar en otra columna
  emite `task.update` con `status`; el cambio se ve al instante. Soltar en la misma columna
  no hace nada. La columna bajo el cursor se resalta mientras se arrastra.
- **Sin mouse:** cada tarjeta tiene un menú `•••` con "Move to" y los otros tres estados.

**Vacíos:** sin tareas, "No tasks yet." con New task; con tareas pero ninguna que pase los
filtros, "No tasks match these filters." con "Clear filters".

### Componentes

`TaskList` se reescribe como árbol (mismo nombre). Nuevos en
`frontend/src/shared/components/`: `TaskBoard`, `TaskCard`, `TaskFilters`, `PriorityPill`, `DuePill`, `LabelChip`,
`LabelPicker` y `settings/Labels.tsx`. `TaskRow` cambia. Las vistas siguen sin declarar
componentes propios (`views/views.test.ts`).

Los colores de etiqueta y de prioridad son tokens en el CSS (`--label-gray` … `--label-pink`;
prioridad reusa `--danger` para `urgent` y tokens existentes para el resto).

## Errores y bordes

- **Op rechazada** (`forbidden` o `bad_request`): como hoy, el desktop descarta la op y pide
  un resync; el snapshot nuevo revierte el cambio optimista (una tarjeta soltada vuelve a su
  columna). No se agrega un aviso propio.
- **Etiqueta borrada por otro** mientras está puesta o filtrada: desaparece de los chips y del
  filtro Label; si era la única elegida, el filtro vuelve a todas.
- **Dos personas crean el mismo nombre a la vez:** el server rechaza la segunda
  (`bad_request`); el cliente revierte las dos ops del lote y, cuando llega la existente, se
  puede elegir. Sin merge automático.
- **Fecha vencida:** `dueDate` anterior a la fecha local de hoy y estado distinto de
  Completed.
- **`localStorage` que falla:** List, sin filtros, Sort Updated, grupos abiertos salvo
  Completed.
- **Proyecto sin tareas:** el árbol muestra "None" en cada grupo.

## Tests

**Server**

- `storetest`: `labels` con nombre único sin mayúsculas; borrar una etiqueta borra sus
  `task_labels`; `priority` y `due_date` se guardan y se leen. Pasa en `memstore` y
  `pgstore`. (No hay op para borrar tareas; el cascade desde `tasks` solo lo usa el borrado
  del proyecto.)
- `ops_test`: `task.create` y `task.update` con `priority`, `dueDate` y `labelIds`; prioridad
  y fecha inválidas; `dueDate: ""` borra; `label.create` con color por defecto y nombre
  repetido; `label.update` y `label.delete` de un member responden `forbidden`;
  `label.delete` saca la etiqueta de las tareas; `task.label.add` con etiqueta desconocida o
  repetida; el snapshot trae `labels` y `taskLabels`.

**Frontend**

- `apply.test` y `snapshot.test`: ops nuevas; `label.delete` limpia `labelIds`; tarea sin
  `priority` queda en `none`.
- `LabelPicker`: busca, marca y desmarca; "Create “x”" con mayúsculas distintas de una
  existente usa la existente.
- `CreateTaskDialog`: emite `label.create` antes de `task.create`, que lleva `priority`,
  `dueDate` y `labelIds`; con estado inicial lo preselecciona.
- `TaskDetail`: cambiar prioridad, poner y borrar fecha, poner y sacar etiquetas emiten sus
  ops.
- Settings → Labels: un member la ve sin controles; un admin renombra, cambia color y borra
  con confirmación.
- Árbol: grupos por estado, Completed cerrado, `+` abre el diálogo con ese estado, respeta
  Search, Label y Assignee, fecha vencida marcada.
- List y Board: tab recordado; filtros Status, Label, Assignee y Search; Sort por prioridad
  y por fecha; vacío con "Clear filters".
- Board: `dragStart` + `drop` en otra columna emite `task.update` con `status`; en la misma
  columna no emite; "Move to" del `•••` emite lo mismo.
- `contrast.test.ts` incluye los 8 colores de etiqueta.

Al terminar: rebuild del frontend y relanzar el desktop.

## Fuera de alcance

- Reordenar tarjetas a mano dentro de una columna (no hay `rank`).
- Subtareas, Timeline, comentarios y adjuntos en tarjetas.
- Filtro por prioridad; agrupar el árbol por etiqueta o prioridad.
- Eventos o notificaciones por prioridad, fecha o etiquetas.
- Rediseño de Team, Overview y Home (R4).

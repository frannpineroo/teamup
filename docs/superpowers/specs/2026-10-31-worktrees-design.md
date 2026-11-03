# Worktrees — un worktree por tarea, estilo Orca

Estado: diseño (2026-10-31).

## Por qué

Hoy cada usuario tiene **un solo clon** por proyecto (`device_workspaces.local_path`). "Work on
this" hace checkout de la rama de la tarea en ese clon y abre la terminal del agente ahí. Si el
usuario abre un segundo agente sobre otra tarea, los dos comparten directorio y se pisan los
cambios.

El usuario hoy trabaja con worktrees (en Orca), uno por ficha de Trello. Tomar una ficha le
lleva 5-10 min (verla, asignársela, moverla a doing), y ya le pasó que él y un compañero
empezaron la misma ficha sin saberlo.

Éxito: cada tarea se trabaja en su propio worktree, aislado; empezar una tarea la reclama al
instante (asignada + In progress, visible para todo el equipo); y en la app se ve, por
worktree, quién trabaja en qué.

## Qué se construye

### Tipos de worktree

- **Principal:** el clon que ya existe (`local_path`). Siempre está; no se puede renombrar ni
  eliminar. Se muestra como `main` (o el nombre de su rama actual) con la etiqueta "principal".
- **De tarea:** creado para una tarea, en la rama de la tarea.
- **Suelto:** sin tarea, para probar algo, levantar docker, revisar un PR. Se puede ligar a una
  tarea después.

### Acciones

- **Crear desde el sidebar u Overview** (botón "＋"): pide nombre, rama nueva (sugerida desde el
  nombre o la tarea, y editable), rama de partida, tarea opcional y agente, y abre ese agente en el
  worktree. Con tarea, se comporta como "Work on this" (abajo); si la tarea ya tiene rama, se usa
  esa.
- **Work on this** en una tarea: si no existe un worktree mío para esa tarea,
  crea el worktree en la rama de la tarea (`task.branch`, o crea `task-N-<slug>` con
  `branchFor` y la guarda con `task.update {branch}`, como hoy) y abre la terminal del agente con
  el prompt de contexto **en el directorio del worktree**. Ya no hace checkout en el principal.
  - Si mi worktree de esa tarea ya existe, Work on this abre **una pestaña nueva del agente con el
    prompt** en ese worktree (como hoy, pero en su directorio). **[decisión mía]**
  - Si la rama de la tarea está checkouteada en el principal o en un suelto, ese cuenta como el
    worktree de esa tarea y la pestaña se abre ahí (git no deja checkoutear una rama dos veces). Un
    suelto queda ligado. Si está en un worktree ligado a otra tarea, es un error: el agente de una
    tarea no entra al directorio de otra. No se mueve el principal de rama. **[decisión mía]**
  - Si no se puede crear el worktree, se muestra el error con Retry y Cancel, sin "abrir igual":
    abriría el agente en otro directorio.
  - Una rama nueva parte de `origin/<rama por defecto>`, después de un `git fetch`; si el fetch
    falla (sin red), de lo último conocido de `origin/<rama por defecto>`, o de la rama por defecto
  local si no hay `origin`. Nunca de lo que tenga checkouteado el
    principal. **[decisión mía]**
- **Reclamar la tarea** al crear un worktree de tarea, al ligar un suelto a una tarea y en cada
  Work on this (es idempotente): si el usuario no está asignado, `task.assign`
  con su id; si la tarea está en `backlog`, `task.update {status: in_progress}`. Ops existentes,
  sin cambios de protocolo. (Hoy Work on this no cambia estado: esto es nuevo, pedido por el
  usuario.)
- **Aviso si otro ya la tiene** (tipo ayuda, nunca bloquea): si otro miembro tiene un worktree
  para esa tarea, antes de crear se muestra "Ana ya trabaja en #42 en su worktree
  (task-42-...). Podés seguir igual; te sumás como asignado." con "Crear mi worktree" y
  "Cancelar". Si sigue, se suma como asignado y su worktree usa **la misma rama**
  (`task.branch`), cada uno desde su máquina, sincronizando con pull/push como en git normal
  (decisión del usuario). El worktree parte de `origin/<task.branch>` si existe en el remoto
  (después de un `git fetch`), si no de la rama local; si la rama ya existe local, se usa esa y el
  pull queda en manos del usuario. Así pushes y PR de los dos quedan ligados
  a la tarea sin cambiar el servidor.
- **Renombrar:** cambia solo el nombre que se muestra, no la rama. **[decisión mía]**
- **Ligar a tarea** (solo un worktree suelto): queda asociado a la tarea; no cambia la rama.
- **Eliminar:** si hay cambios sin commitear, commits sin pushear, archivos ignorados (`.env`, que
  git borra sin preguntar) o terminales abiertas, avisa y pide confirmación. Termina sus terminales
  y espera antes de borrar; si aparecieron más cambios que los mostrados, no borra.
  Borra el directorio del worktree (`git worktree remove`), no la rama. **[decisión mía]**
- **Aviso al terminar la tarea:** cuando la tarea de un worktree mío pasa a `completed` o su PR
  se mergea, el worktree muestra "Tarea terminada · ¿eliminar worktree?". **Nunca se borra
  solo** (decisión del usuario).

### Dónde se ve (opción A elegida por el usuario)

- **Sidebar:** la sección "Terminals" pasa a ser **"Worktrees"**. Cada worktree mío es un grupo:
  nombre, rama o tarea (`#42 Login con Google · task-42-login`), y debajo sus terminales. El
  principal va primero. Un indicador muestra si su agente está trabajando (misma señal que hoy da
  "Working now"). Menú contextual: Renombrar · Ligar a tarea · Eliminar. "＋" en el encabezado
  de la sección crea un worktree; "＋" por worktree abre una terminal nueva en ese directorio.
- **Overview:** nueva sección arriba, **"Worktrees del equipo"** (en la UI, `Team worktrees`): tarea (o nombre si es suelto),
  quién, rama, estado (agente trabajando / inactivo / suelto), y un marcador "misma tarea" cuando
  dos personas tienen worktree de la misma tarea. Botón "＋ Nuevo worktree". Las secciones
  actuales (My tasks, Due soon, In motion) siguen debajo.
- Los worktrees de compañeros son **solo lectura** (viven en sus máquinas). Los míos se abren con
  click: seleccionan su primera terminal o abren una nueva si no tiene.
- **Contexto de Git:** el panel de Git / cambios trabaja sobre el worktree seleccionado (el de la
  terminal activa), no siempre sobre el principal.

### Cómo se entera el equipo

Por **presencia**, que ya existe y es efímera (hub WS, TTL 15 s, nunca en Postgres). Hoy hay
una entrada de presencia por usuario por proyecto y la última pestaña de tarea gana. Se agrega
al frame `presence` una lista `worktrees`: por cada worktree del usuario, `{name, branch,
taskId?, working}`. El principal solo se publica mientras tiene terminales. Solo se ven los worktrees de quien está conectado. **[decisión mía]**:
alcanza para el caso de uso, porque el reclamo durable ya lo dan la asignación y el estado de la
tarea, que sí se persisten. "Working now" (sidebar, `TaskRow`, `WorkingOnThis`) pasa a leer la
lista `worktrees[].working`, así una persona con agentes en varias tareas aparece trabajando en
todas; `currentTaskId` queda por compatibilidad. **[decisión mía]** Cambio de spec en `shared/api.md` (frame `presence`) y
`shared/entities.md` (Presence), en el mismo PR.

### Datos locales

- Los worktrees se crean con la CLI `git worktree add`: go-git no los crea, aunque sí los lee con
  `EnableDotGitCommonDir` (sin esa opción abre uno enlazado sin error, pero sin refs). La fuente de
  verdad es `git worktree list` del clon principal.
- Lo que git no guarda va en SQLite local, tabla nueva (p. ej. `device_worktrees`: workspace,
  path, nombre visible, taskId, creado). Se reconcilia con `git worktree list` al abrir el
  proyecto: entradas sin directorio se descartan; worktrees creados fuera de teamup aparecen como
  sueltos con el nombre de su carpeta.
- Ubicación: carpeta hermana del clon, `<padre>/<repo>.worktrees/<nombre>`. **[decisión mía]**
- Las pestañas de terminal guardan a qué worktree pertenecen (hoy `TerminalInfo` no tiene cwd).
- El escaneo de pushes (reflog) no cambia: los worktrees comparten reflogs y refs remotos con el
  clon principal, y los cursores son por proyecto.

## No objetivos

- Todo lo demás de Orca (diffs lado a lado, PRs por worktree, etc.). El usuario pidió solo crear,
  eliminar y renombrar.
- Borrar worktrees automáticamente.
- Bloquear que dos personas trabajen la misma tarea.
- Persistir worktrees en el servidor o verlos de compañeros desconectados.
- Grabación de voz: proyecto aparte.

## Anti-objetivos

- Que el agente de una tarea escriba en el directorio de otra tarea.
- Que tomar una tarea siga requiriendo pasos manuales (asignarse, moverla) además de Work on this.

## Restricciones

- `shared/api.md` y `shared/entities.md` son normativos: los cambios de presencia van ahí, mismo PR.
- Server, desktop y frontend no se desvían de `entities.md`.
- Componentes solo en `frontend/src/shared/components`. UI mínima (sin botones de volver extra).

## Decisiones del builder

- Qué pasa con proyectos sin clon vinculado (hoy Work on this abre la pestaña sin rama): mantener
  ese comportamiento.
- Detalle visual del grupo en el sidebar, siguiendo el diseño macOS actual (R5).
- Cómo se detecta "PR mergeado" para el aviso, con lo que ya existe de reviews/PRs.

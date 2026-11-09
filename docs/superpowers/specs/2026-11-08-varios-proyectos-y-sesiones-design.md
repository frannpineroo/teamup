# Varios proyectos a la vez e historial de sesiones

Estado: diseño (2026-11-08). Reemplaza el borrador `2026-11-07-historial-de-sesiones-design.md`
de la rama `historial-sesiones`, que queda incorporado acá.

Las marcas **[decisión mía]** son decisiones del diseñador que el usuario no pidió; todo lo demás
lo pidió o confirmó el usuario.

## Por qué

El usuario trabaja en varios proyectos del trabajo a la vez, cada uno con varios agentes (Claude
Code, Codex) en distintos worktrees. Ejemplo real:

- **delfin:** dos terminales, dos agentes Claude, cada uno con su tarea y su worktree.
- **oikos:** cuatro terminales, tres Claude y un Codex; el usuario está mirando la de Codex.

Le avisan que terminó la tarea 2 de delfin. Elige delfin en el selector de proyectos y aparece
directamente la terminal de la tarea 2, porque era la última que había mirado antes de pasar a
oikos. Revisa lo que hizo el agente y vuelve a oikos, que sigue tal cual lo dejó. Así trabaja hoy
con Orca y no le molesta en ningún momento.

En teamup eso no se puede: cambiar de proyecto (o ir a Home) mata todas las terminales.

Además quiere, en el panel derecho, la lista de todos los chats que tuvo con agentes: ver cuáles
están trabajando ahora y **retomar una sesión anterior** con un clic, sin buscar su id a mano. Orca
tiene un panel "Historial de sesiones de agentes" que el usuario usa y tomó como referencia.

Éxito:

1. Ir y venir entre proyectos con agentes corriendo, sin que nada se corte, y encontrar cada
   proyecto como quedó.
2. Saber, sin abrir nada, que un agente de otro proyecto terminó, y llegar a él en dos clics.
3. Desde teamup, encontrar una sesión pasada de cualquiera de sus agentes y retomarla con un clic
   en el worktree donde corrió.

## Parte 1: varios proyectos a la vez

### Terminales que sobreviven

- Cambiar de proyecto o ir a Home **no cierra ninguna terminal** ni pide
  confirmación. Los agentes de los proyectos que no se están viendo siguen corriendo.
- Una terminal solo muere cuando el usuario cierra su pestaña o sale de teamup. Al salir se
  mantiene el aviso de confirmación que existe hoy, contando las pestañas vivas de **todos** los
  proyectos.
- Cerrar sesión (sign out) o perder la sesión sí cierra todas las terminales de todos los
  proyectos. Sign out confirma contando todas las pestañas; perder la sesión no confirma: sin usuario no hay proyectos. **[decisión mía]**
- No existe una acción de menú "Close project". `closeProject()` se llama después de abandonar o borrar un proyecto: cierra solo sus terminales y su sync y vuelve a Home, sin confirmar.
- No hay límite de proyectos abiertos a la vez. **[decisión mía]**

### Cada proyecto recuerda dónde quedaste

- Al volver a un proyecto aparece como se dejó: worktree seleccionado, pestañas de cada worktree,
  pestaña activa, paneles divididos y avisos pendientes (puntos).
- Ese recuerdo vive mientras teamup está abierto. Al salir de la app las terminales mueren igual que
  hoy, así que no se guarda nada entre reinicios. **[decisión mía]**
- El panel derecho (abierto o cerrado, qué pestaña) sigue siendo una preferencia global como hoy,
  no por proyecto. **[decisión mía]**

### Avisos de agentes de otros proyectos

- Ya existen el punto por pestaña y el punto por worktree en el sidebar izquierdo (fase 13 y
  terminales y pestañas). Pasan a ser **por proyecto**: los avisos de delfin se ven en delfin, no en
  oikos. El sidebar izquierdo no cambia.
- **Selector de proyectos (dropdown):** cada proyecto de la lista muestra un punto cuando un agente
  suyo terminó o espera.
- **Botón cerrado del selector** (el que muestra el nombre del proyecto actual): muestra un punto
  cuando algún **otro** proyecto tiene un agente que terminó o espera.
- El punto de "tareas asignadas nuevas" que ya muestra el selector se mantiene. Cómo se distinguen
  los dos puntos lo decide el builder siguiendo R5, sin sumar texto. **[decisión mía]**
- El camino habitual del usuario es: ve el punto en el selector, elige el proyecto, aparece la
  última terminal que miró y, si el aviso es de otro worktree, lo encuentra por el punto del
  sidebar.

### Notificaciones de macOS

- Un clic en la notificación de un agente de otro proyecto cambia a ese proyecto, a su worktree y a
  la pestaña del agente. Hoy solo funciona si la pestaña es del proyecto abierto.

### Home

- Home no cambia, salvo que ya no cierra nada. Las tarjetas de Home no muestran avisos de agentes.
  **[decisión mía]**

## Parte 2: historial de sesiones de agentes

### Origen de los datos

- **Solo las sesiones del usuario, leídas de su Mac.** Nada pasa por el server: cada agente es
  personal por usuario.
- Agentes soportados en esta fase: **Claude Code** (`~/.claude/projects/<carpeta>/<id>.jsonl`) y
  **Codex** (`~/.codex/sessions/AAAA/MM/DD/rollout-*.jsonl`). Otros CLIs quedan para después.
  **[decisión mía]**
- De cada sesión se toma: id, agente, carpeta donde corrió (`cwd` del archivo), primer mensaje del
  usuario, último mensaje del agente, cantidad de mensajes, cantidad de subagentes, última
  actividad y modelo. Las sesiones sin mensajes del usuario no se listan. **[decisión mía]**
- Subagentes: no se listan como sesiones propias; solo se cuentan en la sesión padre ("1
  subagente"), como en Orca. Claude Code: archivos en la carpeta `subagents/` de la sesión. Codex:
  sesiones con `parent_thread_id` igual al id de la sesión. **[decisión mía]**

### Dónde se ve

- Una pestaña nueva del **panel derecho** (⌘⇧D), "Sessions", junto a las que ya tiene. El sidebar
  izquierdo queda como está.
- Selector de alcance, como en Orca:
  - **Worktree:** sesiones cuya carpeta es el worktree seleccionado.
  - **Project:** sesiones de cualquier worktree del proyecto (el clon y `<repo>.worktrees/*`),
    agrupadas por worktree.
  - **All:** sesiones de cualquier carpeta, agrupadas por carpeta (nombre corto + ruta).
- Alcance inicial: Worktree. Si no hay worktree al que apuntar (proyecto sin clon vinculado, o
  "Other terminals" seleccionado), se abre en All y Worktree/Project quedan deshabilitados.
  "Sessions" no muestra el "vincular carpeta" de las otras pestañas del panel: All funciona sin
  clon. **[decisión mía]**
- **Buscador** que filtra por texto del primer y último mensaje.
- Contador ("64 of 298 sessions") y orden por última actividad; se muestran las más recientes y un
  "Show more". **[decisión mía]**
- No se muestra la línea de Orca "Analizados N archivos · Ahora mismo". **[decisión mía]**
- Cada fila: primer mensaje del usuario como título (una línea), un pedazo del último mensaje del
  agente, ícono del agente (`AgentIcon`), cantidad de mensajes, cantidad de subagentes (si hay),
  hace cuánto y modelo.
- **Flecha para desplegar** la fila: muestra completos el primer mensaje y el último del agente, la
  carpeta y el id de la sesión. **[decisión mía]**
- **Menú "…"** de la fila: Resume, Copy session ID, Copy resume command. **[decisión mía]**

### Estado en vivo

- Toda pestaña de agente tiene uno de dos estados, detectados en Go (detección nueva, junto a la
  de fase 13):
  - **Trabajando:** el agente está produciendo salida en la terminal ahora.
  - **Esperando:** terminó su turno y está quieto. Se mantiene aunque el usuario ya haya mirado la
    pestaña, hasta que el agente vuelve a trabajar.
- Aparte, el aviso de "sin ver" de hoy (el punto de fase 13, que se borra al mirar la pestaña y
  dispara la notificación) sigue igual, y es el que alimenta los puntos del sidebar y del selector
  de proyectos.
- **Barra de pestañas:** cada pestaña de agente muestra su estado (trabajando / esperando) además
  del punto de "sin ver". El aspecto lo decide el builder siguiendo R5. (pedido del usuario)
- **Sessions:** las sesiones abiertas en una pestaña muestran el mismo estado que su pestaña. Las
  sesiones sin pestaña abierta no muestran estado.
- Un clic en una sesión abierta lleva a su pestaña (cambiando de proyecto y worktree si hace falta)
  en vez de abrir otra.
- Para saber qué sesión corre en qué pestaña: las pestañas retomadas desde este panel se conocen
  por construcción; para las pestañas de agente abiertas de otra forma, el builder decide cómo
  asociarlas (por ejemplo, la sesión cuyo archivo se crea en esa carpeta al abrir la pestaña). Si
  una pestaña no se puede asociar con seguridad, su sesión simplemente no muestra estado.
  **[decisión mía]**

### Retomar

- Un clic en una fila que no está abierta **retoma la sesión**: abre una pestaña nueva con el
  comando de resume del agente (`claude --resume <id>`, `codex resume <id>`), en la carpeta donde
  corrió, y la vista cambia a ese worktree.
- Si la carpeta es un worktree del proyecto abierto, la pestaña va a ese worktree.
- Si la carpeta es de **otro proyecto de teamup** (alcance All), teamup cambia a ese proyecto sin
  cerrar nada (parte 1) y la abre en su worktree. Una carpeta que no es de ningún proyecto va a
  "Other terminals" del proyecto actual.
- **Carpeta borrada:** Claude Code busca la sesión según la carpeta donde corrió, así que no se
  puede retomar desde otra. La fila de Claude Code dice "Folder deleted" y no se abre. Codex no
  depende de la carpeta: se retoma en el worktree principal y la pestaña lo avisa en su primera
  línea. **[decisión mía]**
- Si el CLI del agente no está instalado, la fila lo dice y no intenta abrir.
- Si el archivo de la sesión cambió en el último minuto y no está abierta en una pestaña de teamup
  (puede estar abierta en otra terminal), se pide confirmación antes de abrirla. **[decisión mía]**
- Una pestaña retomada es una pestaña de agente común: no recupera la tarea con la que empezó.
  **[decisión mía]**

### Actualización

- El historial se lee al abrir la pestaña del panel, al terminar una pestaña de agente y con un
  botón de refrescar. No se vigila el disco en continuo. El estado en vivo (punto) sí se actualiza
  solo, porque viene de las pestañas. **[decisión mía]**
- Leer cientos de sesiones no traba la app: el índice se arma en Go y se reusa mientras los
  archivos no cambien (tamaño y fecha). **[decisión mía]**

## No objetivos

- Guardar pestañas o terminales entre reinicios de teamup.
- Cambiar el sidebar izquierdo o agregar una lista de proyectos en él (se mantiene el selector).
- Ver sesiones de compañeros del equipo, o subirlas al server.
- Leer la conversación completa dentro de teamup: es para retomar, no para leer.
- Borrar, renombrar o fijar sesiones.
- Agentes distintos de Claude Code y Codex.

## Anti-objetivos

- **Que cambiar de proyecto corte un agente.** Ningún camino de navegación (selector, Home,
  notificación, retomar una sesión) puede matar una terminal.
- **Que un aviso se pierda o aparezca en el proyecto equivocado.** Un agente que terminó en delfin
  se ve en delfin y en el selector, nunca como si fuera de oikos.
- **Que una sesión no se pueda retomar.** Cada sesión listada tiene que abrirse con su agente y
  continuar donde quedó; si algo lo impide (CLI no instalado, carpeta borrada), la app lo dice en
  vez de abrir una terminal que falla en silencio.

## Restricciones

- Solo desktop + frontend; sin cambios en server ni `shared/entities.md`. Los puertos nuevos del
  desktop se documentan en `shared/api.md` (como `editors` en terminales y pestañas).
- Solo lectura de los archivos de sesión de los agentes: teamup nunca los modifica.
- Componentes solo en `frontend/src/shared/components`. UI mínima, estilo R5, sin selects nativos,
  sin botones de volver ni avisos de salida extra.
- Las pestañas retomadas usan el modelo de terminales por worktree que ya existe (pestañas,
  grupos, "Other terminals").

## Estado actual (relevado 2026-11-08)

- Antes de este cambio, `openProject` y `goHome` pasan por `leave()`, que confirma y cierra todas las terminales. `signOut` no confirma; `closeProject()` solo se llama desde LeaveProject y DangerZone después de salir o borrar el proyecto. Este plan hace que navegar conserve terminales y sync, signOut confirme y closeProject cierre solo ese proyecto.
- `frontend/src/store/terminal.ts`: pestañas, layouts, worktree seleccionado, pestaña activa y
  `waiting` viven en un store global en memoria, sin clave de proyecto; `resetTerminalStore` los
  borra.
- `desktop/internal/bridge`: `Bridge.active` (un solo workspace activo) y `git`, `gitFor`,
  `selected` singleton; `CloseWorkspace` hace `forget(id)`. El sync ya es un mapa por workspace.
- `desktop/internal/termsvc`: sesiones por id, sin proyecto; la detección de espera emite
  `terminal:waiting`.
- `frontend/src/store/alerts.ts` `openTarget`: un target de terminal solo selecciona la pestaña si
  existe; no cambia de proyecto.
- `ProjectSwitcher.tsx`: muestra el punto de tareas asignadas nuevas, no el de agentes.

## Decisiones del builder

- Cómo se separa el estado de terminales por proyecto en el frontend y qué hace el bridge con el
  proyecto activo (git y worktree seleccionado siguen al proyecto que se está viendo).
- Si los proyectos que no se están viendo siguen sincronizando con el server mientras tienen
  terminales, siempre que los avisos de tareas asignadas sigan funcionando como hoy.
- Cómo se distinguen en el selector el punto de agentes y el de tareas asignadas.
- Cómo se parsean los formatos de sesión de Claude Code y Codex (y qué hacer con líneas que no se
  entienden: saltearlas, nunca fallar todo el índice).
- Cómo se lanza el resume desde el bridge (extender `TerminalOpen` o un método nuevo) y cómo se
  marca que una pestaña es la sesión `<id>`.
- Qué hacer con las sesiones de `codex exec` (sin interacción): listarlas solo si `codex resume`
  las abre.
- Cuántas sesiones mostrar por página y el detalle visual de las filas, a partir de Orca y R5.
- Cómo se detecta "trabajando" (umbral de salida, qué cuenta como salida del agente y no eco del
  usuario) y el evento nuevo del bridge, documentado en `shared/api.md`.

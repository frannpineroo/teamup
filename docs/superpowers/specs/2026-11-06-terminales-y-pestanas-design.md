# Terminales y pestañas: una vista por worktree, paneles divididos y atajos

Estado: diseño (2026-11-06).

## Por qué

El usuario trabaja con 3 worktrees, cada uno con dos agentes de Claude y uno de Codex: 9
terminales. Hoy todas aparecen juntas en una sola barra de pestañas del Desk, mezcladas entre
worktrees. Además la barra de pestañas es chica, no se pueden mover pestañas, no hay pantalla
dividida, Shift+Enter no inserta un salto de línea en el agente y casi no hay atajos de teclado.

Referencia del usuario: Orca (barra de pestañas alta, con estado, ícono del agente, título,
× y "+"; botones de dividir en la esquina del panel).

Éxito: cada worktree se siente como un espacio propio con sus agentes, que se pueden ver lado a
lado, y todo lo de todos los días se hace con el teclado.

## Qué se construye

### Una vista por worktree

- Cada worktree (principal, de tarea o suelto) tiene **su propia barra de pestañas** con solo sus
  terminales. El worktree seleccionado en el sidebar decide qué pestañas se ven.
- Cambiar de worktree no corta nada: las terminales del otro siguen corriendo en segundo plano, y
  el sidebar sigue marcando cuándo un agente termina o espera (como hoy). **[decisión mía]**
- Cada worktree recuerda su pestaña activa; al volver, se ve la que estaba.
- Abrir una terminal desde cualquier lugar (Work on this, New worktree, ⌘K, ⌘T, "+") la abre en
  su worktree y cambia la vista a ese worktree.
- El **worktree seleccionado** pasa a ser estado propio del store (hoy se deduce de la pestaña
  activa) y es el **contexto de git**: todas las llamadas `Git*` usan ese worktree, tenga o no
  terminales. **[decisión mía]**
- **Sidebar:** debajo de cada worktree ya no se listan sus terminales (repetiría la barra de
  pestañas). La fila del worktree muestra la marca de "esperando" si alguna de sus terminales
  espera. **[decisión mía]**
- **Worktree sin terminales:** al seleccionarlo se ve el Desk vacío de ese worktree con el menú de
  agentes para abrir una; ya no abre una shell sola. **[decisión mía]**
- **Terminales sin worktree en la lista** (worktree eliminado con pestañas abiertas, o ruta
  desconocida): van a un grupo propio "Other terminals" al final del sidebar, con su propia vista,
  como el `elsewhere` de hoy. Nunca se mezclan con otro worktree. **[decisión mía]**
- **Home:** sus terminales (fuera de un proyecto) usan la misma barra, paneles y atajos; el título
  de una pestaña sin tarea ni worktree es el nombre del agente. El tab fijo Start se mantiene.
  **[decisión mía]**

### Barra de pestañas (estilo Orca)

- Más alta que la actual. Cada pestaña muestra: marca de **esperando** (la señal "waiting" que
  existe hoy; no se agrega detección nueva de "trabajando"), ícono del agente, **título** y × para
  cerrar. **[decisión mía]**
- **Título:** el título de la tarea si la pestaña tiene tarea; si no, `<agente> · <worktree>`.
  Renombrar a mano (lo que existe hoy) sigue funcionando y manda sobre el automático.
  **[decisión mía para pestañas sin tarea]**
- **"+"** al final: abre el menú de agentes existente (Claude, Codex, shell…) en el worktree
  actual.
- Las pestañas se **arrastran** para cambiar el orden, dentro de la barra de su worktree.

### Paneles divididos

- Una pestaña puede tener varios paneles, cada uno con su propia terminal.
- **⌘D** divide el panel activo **en vertical** (lado a lado) con una **shell** nueva en el mismo
  worktree; desde ahí el usuario lanza Claude, Codex o lo que quiera.
- División **horizontal** (arriba / abajo) solo con el botón del panel, sin atajo (⌘⇧D queda para
  el panel derecho). **[decisión mía]**
- Botones arriba a la derecha de cada panel, como en Orca: dividir vertical, dividir horizontal,
  cerrar panel.
- El borde entre paneles se arrastra para cambiar tamaños. El panel activo tiene un borde sutil y
  recibe el teclado; un clic en un panel lo activa.
- El título de la pestaña es el del panel activo. La marca de esperando aparece en la pestaña si
  **cualquiera** de sus paneles espera. **[decisión mía]**
- Para alertas y marcas, un panel **visible en pantalla** (pestaña activa, Desk visible, ventana
  con foco) cuenta como "mirado", esté activo o no: no avisa de algo que el usuario está viendo.
  Fuera de eso, las notificaciones no cambian. **[decisión mía]**
- Cerrar el último panel de una pestaña cierra la pestaña.

### Atajos

| Atajo | Acción |
| --- | --- |
| Shift+Enter | En la terminal: salto de línea sin enviar (Claude Code, Codex) |
| ⌘T | Pestaña nueva en el worktree actual (menú de agentes) |
| ⌘W | Cierra el panel activo; si es el único, la pestaña **[decisión mía]** |
| ⌘⇧W | Cierra todas las pestañas del worktree actual, con confirmación si alguna tiene un proceso vivo **[decisión mía]** |
| ⌘D | Divide en vertical con una shell |
| ⌘E | Abre / cierra el sidebar izquierdo |
| ⌘⇧D | Abre / cierra el panel derecho |
| ⌘P | Buscador (abajo) |
| ⌘1…⌘9 | Salta a la pestaña N del worktree actual **[decisión mía]** |
| ⌘⇧[ / ⌘⇧] | Pestaña anterior / siguiente **[decisión mía]** |

- ⌘K (paleta de comandos) sigue como hoy.
- Fuera del Desk (Tasks, Overview…): ⌘T, ⌘D y ⌘1…9 traen el Desk al frente y actúan; ⌘W y ⌘⇧W no
  hacen nada (nunca cierran la ventana ni algo que no se ve). ⌘E, ⌘⇧D y ⌘P funcionan en todos
  lados, también con el foco en un campo de texto. **[decisión mía]**
- Los atajos funcionan con el foco en la terminal (xterm no se los come) y en el resto de la app.
- Cerrar con un proceso vivo usa la confirmación que ya existe para cerrar terminales.

### Buscador ⌘P

Una lista, agrupada por tipo, filtrada mientras se escribe:

- **Tareas** del proyecto: abre su detalle.
- **Pestañas abiertas** (de todos los worktrees, con el worktree al lado): cambia a ese worktree y
  pestaña. **[decisión mía]**
- **Worktrees:** cambia a esa vista.
- **Archivos** del repo del worktree actual (respetando `.gitignore`): **se abre en el editor del
  usuario** (VS Code o Cursor).

Editor: en Settings se elige VS Code o Cursor; por defecto el primero que esté instalado. Si no
hay ninguno, la opción de archivos lo dice y lleva a Settings. **[decisión mía]**

## No objetivos

- Ver terminales de dos worktrees al mismo tiempo.
- Restaurar pestañas, orden y divisiones al reabrir teamup: al cerrar la app se cierran como hoy.
- Mover pestañas o paneles de un worktree a otro.
- Atajos configurables por el usuario.
- Editor de archivos o vista previa dentro de teamup.
- Dictado por voz (proyecto pausado; su botón flotante se adapta a los paneles cuando se retome).

## Anti-objetivos

- **Que se mezclen terminales entre worktrees** (del usuario). Ninguna barra, panel, atajo
  (⌘W, ⌘⇧W, ⌘1…9) ni el buscador muestra o cierra terminales de otro worktree salvo el salto
  explícito desde ⌘P.

## Restricciones

- Solo desktop + frontend. Sin cambios en el server ni en `shared/entities.md`. `shared/api.md` sí
  cambia (solo documentación de los puertos del desktop): el contexto de git pasa a ser el worktree
  seleccionado, y se agregan `git.listFiles` y el puerto `editors`, en la misma rama.
- Componentes solo en `frontend/src/shared/components`. UI mínima, estilo R5 (macOS), sin selects
  nativos (`MenuButton`).
- Las terminales son xterm.js; el `Desk` se mantiene montado para no perder sesiones ni scrollback
  (también las de worktrees no visibles).
- La presencia de equipo (Team worktrees en Overview) y las notificaciones de agente siguen
  funcionando igual; las notificaciones **funcionan bien** según el usuario y no se tocan.

## Decisiones del builder

- Cómo se envía Shift+Enter a la terminal (la secuencia que esperan Claude Code y Codex).
- Cómo se modela el árbol de paneles en el store y cómo se redimensionan (`ResizeHandle` ya
  existe).
- Cómo se buscan los archivos (git ls-files desde Go, o similar) y cómo se abre el editor (`code`
  / `cursor` CLI o `open -a`).
- Detalle visual de la barra (alto, íconos, estados) a partir de Orca y del diseño R5; capturas en
  ambos temas y tamaños antes de cerrar.
- Atajos que choquen con los de macOS o del WebView: resolverlos sin cambiar la lista del usuario.

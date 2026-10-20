# R5 · Rediseño macOS

Spec de feature. Rediseña la apariencia de toda la app de escritorio para que se sienta una
app de Mac prolija y se entienda sola desde el primer uso. Toca el frontend (`frontend/src`),
el embed del desktop y, en Go, solo las opciones de ventana de `desktop/cmd/teamup/main.go`.
El server, el bridge, [`shared/api.md`](../../../shared/api.md) y
[`shared/entities.md`](../../../shared/entities.md) no cambian.

Maquetas aprobadas (abrir en el navegador):
[`tasks.html`](2026-10-20-r5-rediseno-macos/tasks.html) (Tasks con el panel Git) y
[`desk-vacio.html`](2026-10-20-r5-rediseno-macos/desk-vacio.html) (Desk de un proyecto sin
terminales). Son la referencia de tono, medidas y criterio; el contenido es de ejemplo.

## Por qué

La app anda, pero se ve como una herramienta de Linux: negro puro, todo en monospace
(IBM Plex Mono a 13 px), cajas y bordes rectos. El usuario todavía no la usa en su trabajo, y
antes de distribuirla quiere que quien la abra diga "estoy cómodo trabajando en esta pantalla".
Las referencias son Codex, Linear, Things y Claude Code: limpias, redondeadas y pensadas en
cada detalle.

Lo que se aprendió en el brainstorming: el problema no es el color de acento. Se probaron
tres paletas de acento y ninguna convenció; lo que convenció fue el **criterio** de Codex
(ver abajo). Pintar cosas de colores para que se vean "distintas" es justo lo que no hay que
hacer.

## Objetivos

- Que toda la app comparta un lenguaje visual de app de Mac: el de las maquetas.
- Que cada pantalla diga sola qué se puede hacer ahí, sin explicación.
- Que Desk, dentro de un proyecto y sin terminales, invite a trabajar (no muestre Inicio).

## No objetivos

- Funciones nuevas, salvo las dos que el usuario pidió: el estado vacío del Desk y el
  sidebar y agrupado de Tasks de la maqueta. El resto de las vistas hace lo mismo que hoy;
  cambia cómo se ve y se presenta.
- Login con email y GitHub, y los atajos ⌘K / ⌘D / ⌘E: quedan para después (anotados en
  `docs/PENDIENTES.md`).
- Cambios en el server, el bridge o las specs normativas.

## Anti-objetivos (sería un fracaso aunque funcione)

- Que se vea genérico, "de plantilla", o hecho de apuro.
- Color usado como decoración: etiquetas, logos o íconos de colores sin significado.
- Texto chico y apretado; cajas con borde alrededor de cada cosa.
- Íconos de trazos y tamaños mezclados.

## Lenguaje visual (decidido con el usuario)

- **Paleta oscura neutra**, como Codex: grises, ni negro puro ni marrón. Casi monocromo.
  Valores de referencia de la maqueta: fondo del contenido `#1b1b1b`, sidebars `#171717`,
  riel y barra de título `#141414`, hover `#262626`, selección `#2c2c2c`, líneas `#262626`,
  texto `#ececec` / `#a3a3a3` / `#6e6e6e`.
- **Color solo con significado**: ámbar = en curso, azul = en review o novedad (punto de no
  leído), verde = alguien trabajando ahora / éxito, rojo = error o peligro. Nada más lleva
  color. Los colores de etiqueta que el usuario elige se mantienen, pero se muestran
  discretos (punto o texto), no como bloques de fondo.
- **Tipografía del sistema de Mac** (`-apple-system`, SF Pro) para toda la interfaz, a unos
  15 px en filas y listas, títulos de vista de 24 px semibold. Monospace solo donde es código:
  terminales, diffs, rutas, hashes (`ui-monospace` / SF Mono). Sale la carga de IBM Plex
  Mono desde Google Fonts.
- **Jerarquía con peso y tonos de gris, no con cajas**: filas sin borde, altas (≈ 40 px), con
  esquinas de 10 px; la fila con hover o seleccionada es una píldora gris.
- **Íconos de línea**, un solo trazo (1.6 sobre 24 px) y un solo tamaño por contexto, en el
  riel, el sidebar y las filas.
- **Un solo botón destacado por pantalla**: píldora clara (fondo `#ececec`, texto oscuro).
  El resto de los botones son neutros (gris o solo texto). El componente `Button` único de la
  fase 12 se rediseña; sus variantes siguen.
- **Avisos en píldora arriba al centro**, como el "Imports synced" de Codex (los toasts
  actuales). *Decisión del redactor:* las notificaciones de actividad de compañeros
  (`Notifications.tsx`) siguen abajo a la derecha, pero con el mismo estilo de píldora.
- **Ventana de Mac**: los semáforos sobre la barra de título propia, esquinas y sombras
  nativas; botones de mostrar/ocultar sidebar izquierdo y panel derecho en la barra de
  título. *Decisión del redactor:* se cambian las opciones de ventana de Wails para Mac en
  `desktop/cmd/teamup/main.go` (barra de título oculta con los semáforos encima del
  contenido) y la barra propia del frontend es la región de arrastre de la ventana.
- **Tema**: oscuro como principal. Settings suma Appearance con System / Dark / Light; el
  claro usa los mismos criterios (supuesto aprobado en el resumen; los valores del claro los
  decide quien construye siguiendo la maqueta B del brainstorming: blanco, sidebar gris claro
  de macOS).

## Estructura (decidida)

Riel de íconos a la izquierda → sidebar izquierdo de la vista → contenido → panel derecho
(Files / Git). Dos sidebars, uno a cada costado, como hoy.

- **Riel**: Desk, Overview, Tasks, Reviews, Team, Database con íconos de línea; el seleccionado
  es un cuadrado redondeado gris; un punto azul marca novedades. *Decisión del redactor:*
  Team conserva su punto de no leídos, Reviews suma uno cuando hay PRs en *Needs your
  review* (`needsReview` ya existe) y Desk conserva su punto verde de terminales vivas.
  Abajo, el botón de perfil (iniciales en círculo). Sale el ícono de Settings del riel. El
  toggle del panel derecho pasa a la barra de título. *Decisión del redactor:* el botón de
  perfil abre un menú (nombre y email, Settings, Sign out); Settings sigue siendo una vista
  con su sidebar, y mientras está abierta el botón de perfil se ve seleccionado. Inicio, sin
  proyecto, muestra el mismo botón de perfil.
- **Sidebar izquierdo**: nombre del proyecto grande arriba (con su menú), y a la derecha del
  nombre, búsqueda (y lugar para notificaciones a futuro). Debajo, lo que lista la vista, con
  encabezados de sección en gris y contadores en gris a la derecha.
- **Panel derecho**: segmento Files / Git arriba; el panel Git de la fase 12 con este
  lenguaje (rama con ↑↓, mensaje, botón partido, cambios con M/A/D de color, PRs).
- **Contenido**: título de la vista grande, controles a la derecha (el botón destacado),
  filtros como píldoras con borde sutil.

## Desk dentro de un proyecto (decidido)

Hoy, con un proyecto abierto y sin terminales, Desk muestra Start (la bienvenida de Inicio con
acciones de proyecto y Recent). Eso se ve mal y no tiene sentido dentro de un proyecto.

Nuevo estado vacío del Desk (maqueta `desk-vacio.html`):

- Ícono de terminal y la pregunta "What are we working on in <proyecto>?" centrados.
- Las CLIs de agente detectadas como botones; la primera es el botón destacado, la shell va
  aparte como botón neutro. Elegir una abre la terminal como hoy.
- Debajo, "Pick up a task": las tareas del usuario abiertas, primero las que tienen cambios
  pedidos en su PR, con "Work on this" (el mismo flujo de la fase 11). *Decisión del
  redactor:* "del usuario" = tareas donde es participante; "abiertas" = todo menos Completed;
  orden: cambios pedidos, In progress, Review, Backlog, y dentro de cada grupo la más
  recientemente actualizada primero; hasta 5. Sin tareas, la sección no aparece.
- Sidebar de Desk: las terminales abiertas, quién está trabajando ahora y las ramas recientes
  (lo que ya existe desde el R4, con este lenguaje).

Start (acciones de proyecto + Recent) queda solo en Inicio, cuando no hay proyecto abierto.

## Alcance

Todas las vistas con el lenguaje nuevo: Desk (con terminales y vacío), Overview, Tasks (lista,
board y detalle), Reviews, Team, Database, Settings, Inicio y la pantalla de login y de carga;
también diálogos, paleta de comandos, menús, toasts y el panel derecho.

## Tasks como en la maqueta (decidido)

El usuario eligió la estructura de `tasks.html`, con funciones nuevas:

- **Sidebar de Tasks** (reemplaza el árbol por estado):
  - Filtros guardados: *All tasks*, *Assigned to me*, *Due this week*, cada uno con su
    contador en gris. Elegir uno filtra la lista del centro.
  - *Labels*: las etiquetas del proyecto con contador; elegir una filtra por esa etiqueta.
  - *Recent*: las últimas tareas abiertas por el usuario, con punto azul si su hilo tiene
    mensajes sin leer.
- **Lista del centro agrupada** por estado (In review, In progress, Backlog, Completed), con el
  ícono de estado y el contador en cada grupo; un chip *Group: Status* permite cambiar a
  *Group: None* (la lista plana de hoy). Los filtros y el orden de hoy siguen funcionando
  sobre la lista agrupada.
- El "+" de cada grupo del árbol de hoy pasa al encabezado del grupo en la lista.

*Decisiones del redactor:* "Due this week" = vence de hoy al domingo de esta semana, sin
contar Completed; "Assigned to me" = soy participante; *Recent* guarda hasta 5 tareas por
dispositivo (`localStorage`), en el orden en que se abrieron; el punto de no leído usa el
índice de no leídos que ya existe para los hilos. El filtro guardado y el agrupado elegidos
se recuerdan junto con la consulta de tareas que ya se guarda hoy.

## Prioridad de tareas

*Decisión del redactor:* la prioridad se muestra como ícono de barras en gris; solo Urgent
lleva color (rojo), porque es la única que pide atención.

## Restricciones

- Componentes solo en `frontend/src/shared/components`; las vistas componen
  (`views/views.test.ts`). Los tokens viven en `:root` de `index.css` (y su variante clara).
- Los tests actuales siguen pasando: cambian clases y estilos, no roles ni nombres
  accesibles, salvo donde la estructura cambia a propósito (Desk vacío, Settings en el riel)
  y entonces los tests se actualizan en la misma tarea.
- Textos de UI en inglés; docs en español; comentarios de código en inglés.
- La UI sigue siendo mínima (sin botones de volver extra ni avisos de salida).
- Al terminar cada tanda de cambios se recompila el frontend y se relanza el desktop.

## Lo que decide quien construye

- Los valores exactos de espaciado, radios y grises más allá de los de referencia, y los del
  tema claro.
- El set de íconos (dibujarlos como SVG propios en `ui.tsx` o tomar geometría de un set
  abierto con licencia compatible); que sean coherentes entre sí.
- El orden de las tareas del plan (sugerencia: tokens, tipografía y `Button` primero; después
  el shell —ventana, riel, sidebars, panel—; después vista por vista).
- Cómo se ve cada vista que no tiene maqueta, siguiendo el criterio de las dos maquetas.

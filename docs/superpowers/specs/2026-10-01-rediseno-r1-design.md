# Rediseño R1: base visual, terminal como vista y Settings de la app

Spec de feature para la primera parte del rediseño de vistas: un sistema visual nuevo (negro
minimalista y monospace), un shell nuevo (riel + panel izquierdo), la terminal como vista a
pantalla completa en vez del panel inferior, y Settings como configuración de la app.
[`shared/api.md`](../../../shared/api.md) y [`shared/entities.md`](../../../shared/entities.md)
siguen siendo normativos; esta feature no cambia ninguna de las dos (es solo frontend y
preferencias locales del dispositivo).

Referencias visuales en `ejemplos/` (raíz del repo): `agent-chat.jpg` (paleta y monospace),
`explorer-sidebar.jpg` (riel, árbol, filas con tag a la izquierda y `•••`), `settings.jpg`
(Settings con nav interna) y `tasks.jpg` (sidebar con secciones y Search). Lo que no entra en
R1 está en `docs/PENDIENTES.md` (R2 Tasks, R3 explorer y git, R4 resto de vistas).

## Contexto

- **Estilo actual.** `frontend/src/index.css` define los tokens en `:root` (fondo azulado
  `#101218`, acento bronce `--brass`, sans Schibsted Grotesk, mono IBM Plex Mono). Todas las
  vistas usan esos tokens. `contrast.test.ts` verifica contraste de texto sobre fondos.
- **Shell actual.** `App.tsx`: titlebar con breadcrumbs, chip de conexión, toggle del panel
  derecho, botón Search ⌘K y el usuario. `Sidebar.tsx`: ProjectSwitcher, nav de cinco vistas,
  botón Terminal, bloque del repo (rama y PRs) y bloque "Connected". `ContextPanel` es un
  `<aside>` vacío a propósito (fase 8.3), abierto por defecto (`lib/panelPref.ts`).
- **Terminal actual (fase 6a).** `TerminalPanel` vive debajo de la vista principal, con modos
  `collapsed | open | maximized`, altura arrastrable (`lib/terminalPref.ts`) y tabs con `+`.
  Se ve colapsado al iniciar. El `+` no funciona: `CliMenu` se abre hacia arriba
  (`bottom: 100%`) dentro de `.terminal-tabs`, que tiene `overflow-x: auto` y lo recorta. Hoy
  solo se abren terminales desde ⌘K ("New terminal: …") o "Work on this".
- **Store de terminal.** `store/terminal.ts` vive fuera de `WorkspaceProvider` a propósito (el
  tráfico de terminal no re-renderiza el workspace). Una tab terminada queda en la lista con
  `exited: code`. Home también monta `TerminalPanel` ("Open terminal" abre un shell en la
  carpeta personal).
- **Settings actual (fases 10 y 10b).** Vista `settings`, a la que se llega desde el menú del
  ProjectSwitcher. Muestra en una sola columna: formulario del proyecto, carpeta en esta
  computadora, miembros, salir, invitaciones y danger zone. No hay Log out en ningún lado
  (`client.signOut` existe).

## Objetivo

Al terminar:

- toda la app usa la paleta negra y gris, con monospace en todo el texto;
- el shell tiene un riel de íconos y un panel izquierdo colapsable con Search y secciones;
- abrir una terminal (desde `+`, ⌘K, "Work on this" o Retry) muestra la vista Desk a
  pantalla completa con el sidebar al costado, y no existe más el panel inferior;
- las terminales se listan en el sidebar o en tabs arriba, según la preferencia de
  Settings → Personalization;
- una terminal se puede renombrar; cerrada o terminada, sale de la lista;
- sin terminales se ve Inicio (la pantalla estilo VS Code que hoy es Home): con sidebar dentro
  de un proyecto, sin sidebar cuando no hay proyecto abierto;
- abrir un proyecto lleva a la vista Desk (Inicio si no hay terminales);
- Settings es de la app: Personalization y Account, más las secciones del proyecto actual;
- se puede cerrar sesión desde Settings → Account.

## Alcance

Entra: tokens y tipografía, riel y panel izquierdo, titlebar, vista Desk (dos modos,
renombrar, Inicio, menú `+`, Ctrl+`), Home convertido en Inicio, Settings de la app
(nav interna, Personalization, Account, reacomodo de las secciones del proyecto).

No entra: el contenido del panel derecho (explorer, R3), árbol de tareas en el sidebar y board
(R2), rediseño de Overview, Tasks, Project, Team, Activity y Home más allá de lo que cambian
los tokens (R2–R4), colores de acento elegibles, idioma, notificaciones, abrir al iniciar el
sistema, buscar actualizaciones, terminales en split, persistir terminales entre reinicios.

## Reglas

- Solo frontend. Ningún cambio en server, desktop, `shared/api.md` ni `shared/entities.md`.
- Las preferencias nuevas son del dispositivo y viven en `localStorage`, como `panelPref`: un
  store bloqueado o vacío cae al valor por defecto y nunca rompe la app.
- El store de terminal sigue fuera de `WorkspaceProvider`.
- Las instancias de xterm no se desmontan al cambiar de vista ni de modo: se ocultan. Cambiar
  de vista no pierde la sesión, el scroll ni el contenido.
- Las vistas que no se rediseñan en R1 no cambian su estructura; solo heredan los tokens. Si
  algo queda ilegible con la paleta nueva, se corrige el color, no el layout.

## Sistema visual

Tokens nuevos en `:root` (mismos nombres donde se pueda, para que las vistas existentes los
tomen sin tocarlas; `--brass` y `--brass-2` se reemplazan por `--accent` y `--accent-2`):

| Token | Valor | Uso |
| --- | --- | --- |
| `--bg` | `#0a0a0a` | fondo de la app |
| `--bg-1` | `#111111` | sidebar, paneles |
| `--bg-2` | `#181818` | inputs, filas en hover |
| `--bg-3` | `#202020` | fila seleccionada |
| `--line` | `#262626` | bordes y separadores |
| `--line-2` | `#363636` | bordes de controles |
| `--text` | `#e6e6e6` | texto principal |
| `--text-2` | `#a3a3a3` | texto secundario |
| `--text-3` | `#8a8a8a` | metadatos, tags |
| `--accent` | `#d4d4d4` | selección, foco, botón primario |
| `--accent-2` | `#525252` | acento atenuado (fondos de selección) |
| `--live` | `#3cba7c` | estados vivos (sin cambio) |
| `--danger` | `#c96b5d` | errores (sin cambio) |

- `--font` pasa a `'IBM Plex Mono', ui-monospace, monospace` (ya cargada desde
  `index.html`); se quita Schibsted Grotesk de `index.html`. Tamaño base 13px.
- Bordes finos de 1px, radios chicos (4–6px), sin sombras salvo menús y diálogos.
- `--text-3` debe tener contraste AA de texto chico sobre `--bg` y `--bg-1`;
  `contrast.test.ts` se actualiza a los tokens nuevos.
- El tema de xterm toma los mismos colores: fondo `--bg`, texto `--text`, cursor `--accent`.

## Shell

Grilla: riel (44px) · panel izquierdo (240px, colapsable) · área principal · panel derecho.

### Riel

- Íconos, de arriba abajo: Desk, Overview, Tasks, Project, Team, Activity. Abajo del todo,
  Settings (engranaje). El activo se marca con `--bg-3` y el ícono en `--text`.
- Team conserva el badge de no leídos. Desk muestra un punto `--live` si hay alguna
  terminal corriendo.
- Cada ícono tiene `aria-label` y `title` con el nombre de la vista.

### Panel izquierdo

- Encabezado: el ProjectSwitcher actual (nombre del proyecto y su menú).
- Fila "Search" con `⌘K` a la derecha: abre la paleta.
- Secciones colapsables, con título en mayúsculas chicas, chevron y guía vertical fina para
  los hijos (estilo `explorer-sidebar.jpg`):
  - **Terminals**: solo en modo sidebar (ver Terminal).
  - **Repository**: la rama (abre Project) y los PRs abiertos, lo que hoy muestra el bloque
    del repo.
  - El bloque "Connected" se mantiene como sección colapsada por defecto.
- El estado abierto o cerrado de cada sección se guarda en el dispositivo.
- Botón para colapsar el panel (queda solo el riel); preferencia del dispositivo. Abierto por
  defecto.
- El usuario actual no aparece en el sidebar.

### Titlebar

- Queda: marca, breadcrumbs, punto de conexión (color por estado, el texto del estado en
  `title` y `aria-label`; se conserva `data-testid="connection"` y `data-status`) y el toggle
  del panel derecho.
- Sale: el botón Search (pasa al panel izquierdo) y el usuario.
- La breadcrumb de Desk dice "Desk" y, si hay una terminal activa, su nombre.

### Panel derecho

Sigue vacío (R3 lo llena). Pasa a estar cerrado por defecto: `loadPanelOpen` cae a `false`
cuando no hay preferencia guardada.

## Terminal

### Vista

- `View` suma `'terminal'`. En la UI se llama **Desk** ("acá trabajo yo": terminales con
  agentes o shell); el nombre visible puede cambiar más adelante sin tocar el código interno.
  La vista ocupa toda el área principal, con el sidebar al costado.
- Se quitan `TerminalPanel`, los modos `collapsed | open | maximized`, la altura, el resize y
  `lib/terminalPref.ts`.
- Los componentes `TerminalView` de todas las tabs quedan montados mientras haya un proyecto
  abierto, aunque la vista activa sea otra; solo el de la tab activa es visible y solo cuando
  la vista es `terminal`.
- Abrir una terminal lleva a la vista `terminal` con esa tab activa: el `+`, la paleta, "Work on
  this", Retry del error y elegir una terminal en el sidebar. El store de terminal avisa
  ("reveal") y el shell cambia la vista; el store no importa el workspace.
- Ctrl+`: desde otra vista va a `terminal`; desde `terminal` vuelve a la vista anterior (si no
  hay, a Overview). Sin proyecto, con terminales abiertas, alterna entre Inicio y las
  terminales (es la forma de volver a Recent / Open folder sin cerrarlas).
- El error de apertura (`error` del store) se muestra arriba de la terminal con Retry y
  cerrar, como hoy.

### Modo sidebar (por defecto)

- Sección **Terminals** del panel izquierdo, con `+` en su encabezado que abre el menú de CLIs.
- Una fila por terminal: tag chico del CLI a la izquierda en `--text-3` y mayúsculas
  (`CLAUDE`, `CODEX`, `GEMINI`, `OPENCODE`, `SH` para shell; si no cabe, se trunca como en la
  referencia), el nombre, y a la derecha un punto `--live` mientras corre. En hover, `•••` con
  Rename y Close.
- La fila activa (vista `terminal` y esa tab) se marca con `--bg-3`.
- Sin terminales, la sección muestra "No terminals" en `--text-3`.
- La vista Desk no tiene barra de tabs: la terminal ocupa todo.

### Modo tabs

- Barra fina arriba de la vista Desk: una tab por terminal (tag, nombre, `×`) y `+` al
  final.
- Doble clic en una tab la renombra en el lugar.
- La sección Terminals no aparece en el sidebar.

### Menú `+`

- El mismo contenido que `CliMenu` hoy: CLIs instalados, Shell, no instalados (eligen el
  comando de instalación, no lo ejecutan) y "Detect again".
- Se posiciona fuera de cualquier contenedor con overflow (portal al `body`, anclado al botón)
  y se cierra con Escape, clic afuera o al elegir.

### Nombre

- Nombre inicial: el que da el bridge para el CLI (`Claude Code`, `Shell`, …). Las que abre
  "Work on this" llevan el título de la tarea (no `#12 · Claude Code`).
- Renombrar: Enter guarda, Escape cancela, vacío vuelve al nombre anterior. Solo local, no
  sobrevive al reinicio (las terminales tampoco).

### Cerrar

- Close sobre una terminal que corre pide confirmación (como hoy); si ya no corre, cierra
  directo. Cerrada, sale de la lista.
- Si el programa que corre adentro termina (escribir `exit` en el shell, salir del CLI), la
  tab se cierra sola y sale de la lista, sin aviso, como una pestaña del navegador o una
  terminal de VS Code. Si era la activa, pasa a ser activa la anterior; si no queda ninguna,
  se ve Inicio.
- Terminales y tareas son independientes: que una tarea cambie de estado o se complete no
  cierra ni toca ninguna terminal. "Work on this" solo usa la tarea para abrir la terminal
  (prompt y nombre) y para encontrar la que sigue abierta, como hoy.

### Inicio

Inicio es la pantalla estilo VS Code que hoy es Home, y es la misma en dos lugares:

- **Dentro de un proyecto**: la vista Desk sin ninguna terminal abierta muestra Inicio,
  con el riel y el panel izquierdo al costado.
- **Sin proyecto** (después de iniciar sesión, o al cerrar el proyecto): Inicio ocupa toda la
  ventana, sin sidebar.

Contenido, igual en los dos casos:

- Columna **Start**: una entrada por CLI instalado ("New Claude terminal"), "New shell", los no
  instalados con "Not installed · opens the install command", "Detect again", y las acciones
  de proyecto que Home ya tiene (abrir carpeta, clonar, unirse con invitación).
- Columna **Recent**: los proyectos recientes, como hoy.
- Si la terminal no está disponible (Windows), no se muestran las entradas de terminal.

Sin proyecto no hay sidebar, así que las terminales que se abren desde Inicio se listan en la
barra de tabs (sin importar la preferencia). Cerrar la última vuelve a Inicio. Abrir un
proyecto cierra esas terminales, como hoy (`closeAll`).

## Settings de la app

- La vista `settings` ocupa el área principal con el sidebar al costado, y se divide en una
  nav interna (izquierda, ~200px) y el contenido.
- Se entra por el engranaje del riel. El ítem "Settings" del ProjectSwitcher se mantiene.
- Nav interna:
  - **App**: Personalization, Account.
  - **Project** (con el nombre del proyecto actual): General, Members, Invitations,
    Danger zone.
- Abre en Personalization. La sección elegida no se recuerda entre aperturas.
- Cada sección: título con ícono, bloques separados por líneas, cada bloque con ícono +
  título, una línea de ayuda opcional y el control debajo (estilo `settings.jpg`).

### Personalization

- **Terminal tabs**: selector con dos opciones, "Sidebar" (por defecto) y "Tabs". Se aplica
  al instante y se guarda en el dispositivo.

### Account

- Nombre y email de la sesión, solo lectura.
- **Log out**: una acción nueva `signOut` del store de sesión (hoy no existe; `client.signOut`
  sí) que cierra las terminales (`closeAll`), llama a `client.signOut` y deja la sesión en el
  estado sin usuario, que muestra la pantalla de inicio de sesión. Si hay terminales
  corriendo, pide confirmación antes ("Running terminals will be closed"). Si `signOut`
  falla, se muestra el error y la sesión sigue abierta.

### Project

Las secciones existentes, sin cambios de comportamiento, repartidas:

- **General**: formulario del proyecto y la carpeta en esta computadora.
- **Members**: miembros con rol y Remove, y Leave.
- **Invitations**: invitar y las pendientes.
- **Danger zone**: borrar el proyecto.

Los permisos siguen como en la 10b: quien no puede administrar ve las secciones en solo
lectura.

## Casos borde

- `localStorage` bloqueado: modo sidebar, panel izquierdo abierto, panel derecho cerrado,
  secciones abiertas.
- Cambiar de modo con terminales abiertas: no se reinicia ninguna; solo cambia dónde se
  listan.
- Abrir una terminal desde la paleta estando en Settings: va a la vista Desk.
- El programa de una terminal termina mientras la vista es otra: sale de la lista.
- Cambiar de proyecto o perder el acceso: las terminales se cierran como hoy.
- Nombres largos de terminal: se truncan con `…` en filas y tabs; el nombre completo va en
  `title`.

## Tareas

### Tarea 1. Tokens y tipografía

Tokens nuevos, monospace global, quitar Schibsted Grotesk, tema de xterm y
`contrast.test.ts`. Revisar que las vistas existentes no queden con colores ilegibles (por
ejemplo usos directos de `--brass`).

### Tarea 2. Shell

Riel, panel izquierdo (ProjectSwitcher, Search, secciones Repository y Connected colapsables,
colapsar el panel), titlebar sin Search ni usuario, punto de conexión, panel derecho cerrado
por defecto. Preferencias del dispositivo para las secciones y el panel.

### Tarea 3. Store de terminal

Quitar modos, altura y `terminalPref`. Sumar nombre editable, nombre inicial con la tarea,
salida del programa que quita la tab, "reveal" al abrir o elegir, preferencia de modo
(`sidebar | tabs`) en el dispositivo. Tests del store.

### Tarea 4. Vista Terminal

`View` `'terminal'`, xterm siempre montadas, modo sidebar (sección Terminals con filas y
`•••`), modo tabs, menú `+` en portal, renombrar, confirmación al cerrar,
Inicio (componente único, con el contenido de Home más las entradas de terminal) dentro del
proyecto, abrir un proyecto lleva a la vista Desk, Ctrl+` con vista anterior, breadcrumb. Quitar `TerminalPanel`. Tests,
incluido uno que abre una terminal desde el `+` (el bug actual).

### Tarea 5. Inicio sin proyecto

Home pasa a ser Inicio sin sidebar; las terminales abiertas ahí se ven a pantalla completa
con la barra de tabs; cerrar la última vuelve a Inicio. Sin `TerminalPanel`. Tests.

### Tarea 6. Settings de la app

Nav interna, Personalization con el modo de terminal, Account con Log out, secciones del
proyecto repartidas, engranaje del riel. Tests de la nav, de la preferencia y de Log out.

### Tarea 7. Cierre

Quitar CSS muerto del panel inferior y del sidebar viejo, actualizar `AGENTS.md` si menciona
el panel de terminal, `docs/ROADMAP.md` y `docs/PENDIENTES.md` (el bug del `+` resuelto).
Rebuild del frontend y relanzar el desktop.

## Cambios en las specs normativas

Ninguno: no cambian rutas, ops, entidades ni el protocolo de sync.

## Pruebas

Frontend (vitest):

- Tokens: `contrast.test.ts` con los valores nuevos.
- Shell: riel navega y marca la vista activa; badge de Team; punto de Terminal; Search abre la
  paleta; secciones colapsan y recuerdan su estado; colapsar el panel; panel derecho cerrado
  sin preferencia; titlebar sin usuario.
- Store de terminal: abrir revela la vista; renombrar (Enter, Escape, vacío); salida quita la
  tab y elige la activa siguiente; preferencia de modo con y sin
  `localStorage`.
- Vista Terminal: modo sidebar y modo tabs listan las mismas terminales; el `+` abre el menú
  visible y elegir abre la terminal; cerrar con y sin confirmación; Inicio sin terminales
  (con sidebar) y en Windows; nombre de la tarea en "Work on this"; completar una tarea no
  cierra su terminal; abrir un proyecto lleva a la vista Desk; Ctrl+` va y vuelve; cambiar de vista no desmonta las xterm.
- Inicio sin proyecto: sin sidebar; abrir una terminal la muestra con la barra de tabs;
  cerrar la última vuelve a Inicio; abrir un proyecto cierra esas terminales.
- Settings: nav interna, abre en Personalization, cambiar el modo se refleja en el sidebar,
  Log out con y sin terminales corriendo, las secciones del proyecto mantienen los tests de
  la 10b.

Manual: relanzar el desktop y recorrer las vistas con la paleta nueva, abrir terminales desde
`+`, ⌘K y "Work on this" en los dos modos.

## Terminado cuando

- La app entera usa la paleta negra y gris con monospace, sin texto ilegible.
- No existe el panel inferior de terminal; abrir una terminal desde cualquier lado muestra la
  vista Desk a pantalla completa con el sidebar.
- El `+` abre terminales, en los dos modos, y el modo se cambia desde Personalization.
- Las terminales se renombran y salen de la lista al cerrarse o terminar, sin aviso.
- Sin terminales se ve Inicio: con sidebar en un proyecto, sin sidebar sin proyecto.
- Settings tiene Personalization, Account (con Log out) y las secciones del proyecto.
- `npm test`, `tsc -b` y `npm run lint` pasan; el desktop relanzado muestra el diseño nuevo.

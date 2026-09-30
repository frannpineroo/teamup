# Terminal embebida y CLIs de agentes (fase 6a)

Spec de feature para correr, dentro de la app de escritorio, la CLI del agente que use cada
persona (Claude Code, Codex, Cursor Agent, Gemini CLI, opencode) o un shell común, en una
terminal embebida. [`shared/api.md`](../../../shared/api.md) y
[`shared/entities.md`](../../../shared/entities.md) siguen siendo normativos; este documento
fija qué hace la feature, qué cambia en esas specs y cómo sabemos que está terminada.

## Contexto

- **Dirección de producto.** teamup no corre agentes por debajo ni ofrece el login de ningún
  proveedor. Cada persona usa la CLI oficial de su agente dentro de una terminal de la app y
  se loguea con esa CLI, como en Warp. Los agentes son de cada usuario, no son miembros del
  equipo: no aparecen en Team, chats, grupos, menciones ni en el selector de asignados.
- **Fase 6 dividida.** El roadmap juntaba en la fase 6 tres piezas independientes. Quedan así:
  - **6a (este documento):** terminal embebida y detección de CLIs.
  - **6b:** acciones de git desde teamup (cambiar de rama, pull, commit, push).
  - **6c:** línea de presencia "trabajando en #12 con Claude Code" sobre los campos
    `activity` y `currentTaskId` que `Presence` ya tiene.
  - `agent_runs` y el worktree por ejecución salen de la fase 6: no hacen falta para nada de
    lo anterior.
- **Desktop hoy.** Wails v3. El frontend llama métodos de `bridge.Bridge` a través del shim
  `window.teamup` (`desktop/internal/shell/bridgeshim.go`) y recibe el sync por
  `window.wails.Events`. `GitService` solo lee el clon. La carpeta del clon de cada workspace
  vive en `device_workspaces.local_path` (SQLite local).
- **Lo que ya existe de agentes** (tabla `agents`, `chat_configs.agent_id`, `agent_runs`,
  sección Agents de Team, asignar agente) choca con la dirección de producto, pero esta fase
  no lo toca.

## Objetivo

Al terminar, una persona en el desktop (macOS o Linux) puede:

- abrir un panel de terminal abajo de cualquier vista, plegarlo o maximizarlo;
- tocar `[+]` y ver qué CLIs de agentes tiene instaladas, además de "Shell";
- abrir una pestaña con su agente corriendo en la carpeta del repo del workspace;
- instalar una CLI que no tiene: teamup le deja el comando oficial escrito en el prompt y
  ella lo ejecuta con Enter;
- tener varias pestañas a la vez y seguir chateando o moviendo tareas mientras el agente
  trabaja;
- cerrar la app sin dejar procesos huérfanos, con aviso si hay terminales activas.

## Alcance

Adentro:

- Paquetes de desktop `agentcli` (catálogo y detección) y `termsvc` (sesiones PTY).
- Métodos del bridge y eventos de Wails para la terminal.
- `TerminalPort` en `WorkspaceClient` y su implementación en `BridgeClient`.
- Panel de terminal con pestañas, menú de CLIs, plegar, maximizar, altura ajustable y atajo.
- Aviso al cerrar la app con terminales activas.
- Los cambios de `shared/api.md` y `shared/entities.md` que describe este documento.

Afuera:

- Acciones de git (6b). Presencia "trabajando en…" y abrir la terminal desde una tarea (6c).
- Cambios en `agents`, `chat_configs`, `agent_runs` o en la UI de agentes que hay hoy. Se
  anotan en `docs/PENDIENTES.md` para decidir después.
- Windows. El panel muestra que la terminal no está disponible.
- Terminales que sobreviven al cierre de la app o que se restauran al abrirla.
- Configurar fuente, tema o shell. Se usa el `$SHELL` del sistema.
- Paneles divididos y búsqueda en el scrollback.
- Cualquier cambio en el server.

## Reglas generales

- La terminal es **local al dispositivo**. Ni la entrada ni la salida ni las rutas pasan por
  el server, el oplog o los logs.
- teamup **nunca ejecuta un comando de instalación**. Solo lo escribe en el prompt, sin Enter.
- teamup no ve ni guarda credenciales de ningún proveedor. Cada CLI maneja su login.
- No se abre ningún puerto: todo viaja por los métodos y eventos de Wails.
- La salida de la terminal no pasa por el estado de React. Va del evento directo a xterm.
- Los textos de la interfaz van en inglés, como el resto de la app.

## Catálogo de CLIs

Catálogo fijo en `desktop/internal/agentcli`. Comandos de instalación verificados contra la
documentación oficial de cada CLI al 2026-09-29 (macOS y Linux):

| `id` | Nombre | Binario | Comando de instalación |
| --- | --- | --- | --- |
| `claude` | Claude Code | `claude` | `curl -fsSL https://claude.ai/install.sh \| bash` |
| `codex` | Codex | `codex` | `npm install -g @openai/codex` |
| `cursor` | Cursor Agent | `cursor-agent` | `curl https://cursor.com/install -fsS \| bash` |
| `gemini` | Gemini CLI | `gemini` | `npm install -g @google/gemini-cli` |
| `opencode` | opencode | `opencode` | `curl -fsSL https://opencode.ai/install \| bash` |

El orden de la tabla es el orden del menú. Sumar una CLI es sumar una fila al catálogo.

## Detección

- Las apps abiertas desde el Finder no heredan el `PATH` del shell del usuario. Por eso la
  detección le pregunta al **shell de login**: una sola ejecución de
  `$SHELL -lic 'command -v claude; command -v codex; …'` (con `/bin/sh` si `$SHELL` está
  vacío), timeout de 5 s.
- Una CLI está instalada si `command -v` devolvió una ruta absoluta para su binario.
- El resultado se guarda en memoria durante la vida de la app. `Refresh` vuelve a detectar.
- Si el shell falla o se pasa del timeout, todas quedan como no instaladas y la respuesta
  lleva `failed: true`. Nunca bloquea la app; "Shell" siempre está disponible.

## Sesiones de terminal (`termsvc`)

- **Abrir.** `Open` recibe la CLI ya resuelta por el bridge contra el catálogo (título y
  texto a escribir) y arranca `$SHELL -l` en un PTY (`github.com/creack/pty`)
  con `TERM=xterm-256color` y el entorno del proceso de la app.
  - Directorio: la carpeta vinculada del workspace activo. Si no hay carpeta vinculada,
    `~`. Si la carpeta vinculada ya no existe, `~` y se escribe en la terminal la línea
    `The repository folder does not exist; starting in ~` antes del prompt.
  - `cli` vacío: shell pelado.
  - `cli` instalada: escribe `<binario>\r` apenas arranca el shell. Al salir del agente se
    vuelve al shell y la pestaña sigue abierta.
  - `cli` no instalada: escribe su comando de instalación **sin** `\r`.
  - `cli` desconocida: error `terminal_failed`.
- **Escribir y redimensionar.** `Write(id, data)` y `Resize(id, cols, rows)`. Sobre una
  sesión que no existe se ignoran sin error (carreras al cerrar).
- **Salida.** Una goroutine por sesión lee el PTY y agrupa la salida hasta 16 ms o 32 KB, lo
  que llegue primero. Cada grupo sale como evento `terminal:data`
  `{ id, data }` con `data` en base64.
- **Fin del proceso.** Cuando el shell termina, sale `terminal:exit` `{ id, code }` y la
  sesión se borra del servicio.
- **Cerrar.** `Close(id)` manda SIGHUP al grupo de procesos del shell y SIGKILL a los 2 s si
  sigue vivo. `CloseAll()` hace lo mismo con todas.
- **Listar.** `List()` devuelve las sesiones abiertas. Una sesión está `active` si el grupo
  de procesos en primer plano del PTY es distinto del shell (es decir, hay un agente u otro
  programa corriendo).
- **Windows.** El archivo que usa el PTY lleva `//go:build !windows`. En Windows, `Open`
  devuelve `terminal_unsupported` y `Supported()` es `false`.

## Bridge y eventos

Métodos nuevos de `bridge.Bridge`, sumados a `shell.Methods`:

| Método | Devuelve |
| --- | --- |
| `TerminalSupported()` | `bool` |
| `AgentCLIs(refresh bool)` | `{ clis: AgentCli[], failed: bool }` |
| `TerminalOpen(cli string, cols, rows int)` | `TerminalInfo` |
| `TerminalWrite(id, data string)` | nada |
| `TerminalResize(id string, cols, rows int)` | nada |
| `TerminalClose(id string)` | nada |
| `TerminalList()` | `TerminalInfo[]` |

Eventos: `terminal:data` y `terminal:exit`, con las formas de la sección anterior.

Errores con el mismo mecanismo que el resto del bridge (`desktop/internal/bridge/errors.go`):
`terminal_failed` (el PTY no arrancó o la CLI es desconocida) y `terminal_unsupported`.

**Cierre de la app.** Al pedir cerrar la ventana, la desktop llama a `List()`. Si hay
sesiones `active`, muestra un diálogo nativo: "N terminals are still running. Quit anyway?"
(Quit / Cancel). Si no hay, o se confirma, llama a `CloseAll()` y cierra.

## Frontend

### Puerto

En `frontend/src/client/types.ts`:

```ts
export type AgentCli = { id: string; name: string; installed: boolean; installCommand: string }
export type AgentClis = { clis: AgentCli[]; failed: boolean }
export type TerminalInfo = { id: string; cli: string; title: string; active: boolean }

export type TerminalPort = {
  supported(): Promise<boolean>
  clis(refresh?: boolean): Promise<AgentClis>
  open(cli: string, cols: number, rows: number): Promise<TerminalInfo>
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  close(id: string): Promise<void>
  list(): Promise<TerminalInfo[]>
  onData(id: string, cb: (data: Uint8Array) => void): () => void
  onExit(id: string, cb: (code: number) => void): () => void
}
```

`WorkspaceClient` suma `terminal: TerminalPort`. `BridgeClient` lo implementa sobre los
métodos y eventos del bridge. `title` es el nombre de la CLI, o `Shell`.

### Estado

Store propio `frontend/src/store/terminal.ts`, fuera de `WorkspaceProvider`: pestañas
abiertas (`TerminalInfo` + `exited: number | null`), pestaña activa, modo del panel
(`open`, `collapsed`, `maximized`) y altura. La altura se guarda en `localStorage`; el resto
vive en memoria. La salida nunca entra al store.

### Panel

- `TerminalPanel.tsx`, montado en `App.tsx` debajo de `<main>` y a la derecha de la sidebar.
  - Barra de pestañas: una pestaña por sesión con su título y `×`, luego `[+]`, y a la
    derecha maximizar/restaurar y plegar/desplegar.
  - Divisor arrastrable para la altura (mínimo 120 px, máximo 80 % del alto).
  - Maximizado: cubre toda el área a la derecha de la sidebar.
  - Plegado: solo la barra de pestañas.
  - Al arrancar la app, el panel está plegado y sin pestañas.
- `TerminalView.tsx`: una instancia de xterm.js por pestaña (`@xterm/xterm`,
  `@xterm/addon-fit`, `@xterm/addon-web-links`), scrollback de 10 000 líneas y colores del
  tema de la app. Las pestañas inactivas quedan montadas pero ocultas para no perder el
  scrollback. Al cambiar el tamaño, `fit` recalcula y se llama a `resize`.
- `CliMenu.tsx`, el menú de `[+]`:
  1. CLIs instaladas.
  2. "Shell".
  3. CLIs no instaladas, en gris, con la aclaración "Not installed · opens the install
     command".
  4. "Detect again" (llama a `clis(true)`).
  Si la detección falló, arriba del menú: "Could not detect agent CLIs".

### Cómo se abre

- Atajo `` Ctrl+` `` para mostrar u ocultar el panel.
- Botón "Terminal" en la sidebar.
- Paleta de comandos: "New terminal: <CLI>" por cada CLI instalada, y "New terminal:
  Shell".

### Pestañas

- Cuando llega `terminal:exit`, la pestaña muestra `[process exited · code N]` y queda
  abierta hasta que se cierra.
- Cerrar una pestaña `active` pide confirmación con `Dialog`.
- Si `open` falla, no se crea la pestaña y el panel muestra un banner con el mensaje y
  "Retry".

### Windows

Si `supported()` es `false`, el panel muestra "The terminal is not available on Windows
yet" y no ofrece `[+]` ni las entradas de la paleta.

## Cambios en las specs normativas

- `shared/api.md`: `WorkspaceClient` suma `terminal: TerminalPort` con la definición de este
  documento y la nota "Solo desktop. Las sesiones son locales al dispositivo y nunca pasan
  por el server ni por el oplog."
- `shared/entities.md`: `AgentCli` y `TerminalInfo` se suman a "Not persisted", como DTOs que
  sirve el desktop.
- Sin tablas nuevas, sin migraciones, sin cambios en el server.

## Docs

- `docs/ROADMAP.md`: la fila de la fase 6 pasa a tres filas (6a, 6b, 6c) y la sección "Fase
  6" se reescribe sin `agent_runs` ni worktree por ejecución.
- `docs/PENDIENTES.md`: anotar que `agents`, `chat_configs.agent_id`, `agent_runs` y la UI de
  agentes actual chocan con "cada usuario, su CLI" y hay que decidir qué hacer con ellos.

## Pruebas

- `agentcli`: con un `$SHELL` falso (script que imprime rutas para algunas CLIs) se detectan
  las correctas; con un shell que falla o tarda más que el timeout se devuelve `failed` sin
  bloquear; `Refresh` vuelve a detectar.
- `termsvc` (macOS y Linux, shell real sobre PTY): abrir y leer un `echo`; escribir;
  redimensionar; `terminal:exit` con el código correcto; `Close` termina el grupo de
  procesos; `List` marca `active` con un proceso en primer plano (`sleep`); CLI instalada se
  escribe con Enter y no instalada sin Enter; carpeta inexistente arranca en `~` con el
  aviso; agrupado de salida por tamaño.
- Bridge: métodos nuevos con fakes, errores `terminal_failed` y `terminal_unsupported`.
- Frontend:
  - `BridgeClient.terminal` traduce métodos y eventos (base64 a `Uint8Array`, filtro por
    `id`).
  - `CliMenu` ordena instaladas, Shell y no instaladas, y muestra el aviso de detección
    fallida.
  - `TerminalPanel`: abrir, cerrar con confirmación si está activa, plegar, maximizar,
    pestaña terminada, banner de error, estado de Windows.
  - Recibir salida de la terminal no re-renderiza `WorkspaceProvider` ni las vistas.

## Terminado cuando

Verificado en la desktop real, en macOS:

1. `[+]` muestra las CLIs instaladas en la máquina aunque teamup se haya abierto desde el
   Finder, más "Shell" y las no instaladas en gris.
2. Elegir Claude Code abre una pestaña en la carpeta del repo con `claude` corriendo; los
   colores, el resize y copiar y pegar funcionan.
3. Elegir una CLI no instalada deja su comando de instalación escrito en el prompt, sin
   ejecutar.
4. Salir del agente vuelve al shell; `exit` deja la pestaña en `[process exited · code 0]`.
5. Mientras un agente imprime mucho, el chat y las tareas siguen fluidos.
6. Maximizar, plegar, el divisor de altura y `` Ctrl+` `` funcionan, y la altura se
   recuerda entre reinicios.
7. Cerrar teamup con una terminal activa pide confirmación y, al confirmar, no quedan
   procesos huérfanos (`ps` no muestra el shell ni la CLI).
8. `go test ./...` en `desktop` y los tests del frontend pasan.

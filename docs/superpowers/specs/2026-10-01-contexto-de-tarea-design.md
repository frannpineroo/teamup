# Contexto de tarea para el agente (fase 11)

Spec de feature para que **Work on this** deje a la persona en la rama de la tarea y arranque
la CLI de su agente con la tarea ya planteada: título, descripción, checklist y la
conversación reciente. [`shared/api.md`](../../../shared/api.md) y
[`shared/entities.md`](../../../shared/entities.md) siguen siendo normativos; este documento
fija qué hace la feature, qué cambia en esas specs y cómo sabemos que está terminada.

## Contexto

- **Work on this ya existe (6c).** En el detalle de la tarea abre una pestaña de terminal
  ligada a la tarea (`#12 · Claude Code`) y escribe el binario de la CLI elegida; mientras la
  pestaña vive, la presencia dice "Working on #12 with Claude Code". La CLI arranca vacía:
  la persona tiene que contarle al agente qué hacer.
- **Git desde teamup (6b).** `git.checkout(name)` cambia a una rama local o de `origin`;
  `git.createBranch(name)` crea una rama desde HEAD y cambia a ella; los fallos llegan con
  códigos (`invalid_branch`, `git_failed`, `not_linked`, …) y el mensaje de git.
- **La tarea ya tiene rama.** `tasks.branch` existe, se edita a mano en el detalle y el
  evento `git.pushed` (6c) liga un push a la tarea de esa rama.
- **Las CLIs aceptan un prompt inicial** y siguen en modo interactivo: `claude "…"`,
  `codex "…"`, `cursor-agent "…"`, `gemini -i "…"`, `opencode --prompt "…"`.
- **El hilo de la tarea** lo ven todos los miembros del workspace.

## Objetivo

Al terminar, desde el detalle de la tarea #12, **Work on this** con una CLI:

- deja la clone en la rama de la tarea: la que la tarea ya tiene, o una nueva
  `task-12-<slug>` que queda guardada en la tarea para todo el equipo;
- abre la pestaña de la 6c con la CLI arrancando con un prompt que plantea la tarea;
- si algo de git no se puede hacer, lo dice en la tarea y deja elegir entre abrir igual en
  la rama actual o cancelar.

## Alcance

Adentro:

- Elegir, crear y guardar la rama de la tarea al tocar Work on this.
- Armar el prompt de la tarea en el frontend.
- Entregar el prompt a la CLI desde el desktop con un archivo temporal y `$(cat …)`.
- Estado "Preparing…" y fila de error con Open anyway / Cancel en el detalle de la tarea.
- Los cambios de `shared/api.md` que describe este documento.

Afuera:

- Que el agente escriba de vuelta en teamup (comentarios, checklist, estado de la tarea).
- Instrucción final configurable: fase 10.
- Crear la rama desde la rama por defecto actualizada (fetch previo): se crea desde HEAD.
- Pasar archivos, diffs o la PR de la tarea en el prompt.
- Reenviar el contexto a una pestaña que ya está viva: Work on this la enfoca como en la 6c.
- Cambios en el server o en Postgres.

## Reglas generales

- Nunca se abre la pestaña con una rama distinta de la esperada sin que la persona lo elija
  (Open anyway).
- El contenido del prompt nunca pasa por el parser del shell: viaja en un archivo y entra a
  la CLI como un único argumento con `"$(cat '<ruta>')"`.
- El archivo de contexto vive fuera del repo, con permisos `0600`, y se borra cuando la
  pestaña termina.
- Una falla al escribir el contexto no bloquea: la pestaña abre con la CLI sin prompt y un
  aviso.
- Textos de la UI en inglés.

## Rama de la tarea

### Nombre

`branchFor(seq, title)` en el frontend:

- `task-<seq>-<slug>`; el slug sale del título: minúsculas, tildes quitadas (NFD sin marcas
  combinantes), todo lo que no sea `[a-z0-9]` pasa a `-`, guiones repetidos colapsados, sin
  guiones al principio ni al final, cortado a 40 caracteres (y sin guion final tras el corte).
- Slug vacío (título vacío o solo símbolos): `task-<seq>`.

### Elección

Al elegir una CLI en Work on this, con la carpeta vinculada:

1. Rama objetivo: `task.branch` si existe; si no, `branchFor(seq, title)`.
2. Si la rama actual (`git.folder().branch`) ya es la objetivo: nada que hacer.
3. Si la tarea tiene `branch`: `git.checkout(branch)`.
4. Si no la tiene: si la rama objetivo ya existe localmente (`git.branches()`),
   `git.checkout`; si no, `git.createBranch`. En los dos casos, después de cambiar bien, se
   emite `task.update { branch }`.
5. Después de un cambio de rama, `reloadGit()` del workspace, para que Project y la cabecera
   muestren la rama nueva.

Sin carpeta vinculada (`state` distinto de `linked`): no se toca git ni la tarea; la pestaña
abre en `~` con el contexto, como la 6a.

### Errores

Si el paso 3 o 4 falla, no se abre la pestaña. Bajo el botón aparece una fila de error con
el mensaje (el mismo texto que muestra la 6b para ese código) y dos botones:

- **Open anyway**: abre la pestaña en la rama actual; el prompt nombra la rama actual.
- **Cancel**: cierra la fila.

## Prompt

`taskPrompt(input)` en `frontend/src/lib/taskPrompt.ts`, función pura:

```ts
type TaskPromptInput = {
  seq: number
  title: string
  description: string
  branch: string | null        // la rama en la que va a trabajar el agente
  checklist: { text: string; done: boolean }[]
  messages: { author: string; at: string; body: string }[] // del hilo de la tarea, viejos primero
}
```

Salida (Markdown):

```markdown
# Task #12: Login con GitHub

Branch: task-12-login-con-github

## Description
<descripción, o "(none)">

## Checklist
- [x] Registrar la app OAuth
- [ ] Callback en el server

## Recent conversation (last 20 messages)
- Ana (2026-09-30 14:02): <mensaje>

Work on this task in this repository. Ask before doing anything destructive.
```

- `Branch:` se omite si no hay rama (sin carpeta vinculada).
- `## Checklist` y `## Recent conversation` se omiten si no hay ítems o mensajes.
- Solo los últimos 20 mensajes, en orden cronológico; el título de la sección dice
  `(last 20 messages)` solo si había más de 20, si no `## Recent conversation`.
- Cada cuerpo se corta a 2000 caracteres con `…`; los saltos de línea de un mensaje se
  mantienen, con las líneas siguientes indentadas dos espacios.
- Fecha en hora local `YYYY-MM-DD HH:MM`; autor por `displayName`.
- La última línea es siempre la instrucción fija.

## Entrega a la CLI

### Frontend

- `TerminalTask` suma `prompt?: string`: `{ id, seq, prompt? }`.
- `BridgeApi.TerminalOpen(cli, taskId, taskSeq, prompt, cols, rows)`; sin prompt, `''`.

### Desktop

- `agentcli.CLI` suma `PromptFlag string`: `""` (argumento posicional) para `claude`,
  `codex` y `cursor`; `"-i"` para `gemini`; `"--prompt"` para `opencode`.
- `Bridge.TerminalOpen(cli, taskID string, taskSeq int, prompt string, cols, rows int)`.
  Con `prompt` no vacío y `taskID`:
  - escribe `<UserConfigDir>/teamup/context/<taskID>.md` (carpeta `0700`, archivo `0600`),
    pisando el anterior; `taskID` se valida contra `[A-Za-z0-9_-]+` antes de usarlo en la
    ruta;
  - CLI instalada: `Input` = `<binario> [<PromptFlag> ]"$(cat '<ruta>')"\r`, con la ruta
    entre comillas simples y cada `'` interna escrita como `'\''`;
  - CLI no instalada: `Input` = comando de instalación (como hoy) y `Notice` =
    `Task context: <ruta>`;
  - Shell: sin `Input`, `Notice` = `Task context: <ruta>`;
  - el `OnExit` de la pestaña borra el archivo y después lee los push (6c);
  - los archivos que quedan por un cierre de la app o un cuelgue se borran al arrancar
    (antes de que exista cualquier pestaña) y al cerrar, después de terminar las pestañas;
  - un prompt que empieza con `-` se guarda con un espacio adelante, para que la CLI nunca
    lo lea como una opción.
- Si no puede escribir el archivo: la pestaña abre como hoy (binario sin prompt) con
  `Notice` = `Could not write the task context`.

## Frontend: Work on this

- Hook `useWorkOnTask(task)` en `frontend/src/store/workOnTask.ts`:
  `{ start(cli: string): Promise<void>; busy: boolean; error: { message: string; cli: string } | null; openAnyway(): Promise<void>; dismiss(): void }`.
  `start` hace rama → prompt → `terminal.openTab(cli, 80, 24, { id, seq, prompt })`.
  Mientras corre, `busy` es `true` y una segunda llamada no hace nada.
- `WorkOnThis` (TaskDetail) usa el hook: el botón muestra `Preparing…` y queda deshabilitado
  con `busy`; con pestaña viva de la tarea la enfoca sin llamar a `start`, como en la 6c; con
  `error` muestra la fila de error.
- Los mensajes del prompt salen del hilo de la tarea (`task.conversation` del modelo de
  vista), el checklist de `task.checklist`.

## Casos borde

- Ya en la rama de la tarea: no se toca git; la pestaña abre con el contexto.
- La tarea tiene `branch` que no existe ni local ni en `origin`: `checkout` falla, fila de
  error.
- La rama nueva ya existe localmente pero la tarea no la tenía: checkout y se guarda.
- Cambios sin commitear que no chocan: git los lleva a la rama nueva (comportamiento de
  `git switch`); si chocan, fila de error y nada cambia.
- Doble clic en Work on this o en un ítem del menú: una sola pestaña.
- Título con tildes o emoji: el slug queda ASCII.
- Mensaje con comillas, `$`, backticks o saltos de línea: llega igual a la CLI.
- Prompt muy largo (20 mensajes de 2000 caracteres): ≈ 45 KB, por debajo del límite de
  argumentos de macOS y Linux.
- Fish anterior a 3.4 (sin `$(…)`): la CLI recibe el texto literal `$(cat …)`; fuera de
  alcance.
- Bug conocido de `cursor-agent` que a veces repite un prompt pasado como argumento: fuera de
  alcance.

## Cambios en las specs normativas

- `shared/api.md`:
  - `TerminalPort.open(cli, cols, rows, task?: { id, seq, prompt? })`;
  - en la sección de la terminal: con `prompt`, el desktop lo escribe en
    `<UserConfigDir>/teamup/context/<taskId>.md` (`0600`, se borra al terminar la pestaña)
    y arranca la CLI con `"$(cat '<ruta>')"` como prompt inicial (`-i` en Gemini CLI,
    `--prompt` en opencode); CLI no instalada o Shell muestran la ruta como aviso.
- `shared/entities.md`: sin cambios (`tasks.branch` ya existe).
- Sin cambios en el server.

## Docs

- `docs/ROADMAP.md`: fila de la 11 a ✅ y su sección actualizada.
- `docs/PENDIENTES.md`: quitar del menor de la 6c el doble clic en Work on this.
- `AGENTS.md`: en Desktop, mencionar la carpeta `context/` junto a `teamup.db`.

## Pruebas

Frontend (Vitest):

- `branchFor`: título normal, tildes, emoji, solo símbolos, vacío, largo (40 y sin guion
  final).
- `taskPrompt`: completo; sin rama; sin checklist; sin mensajes; descripción vacía
  ("(none)"); más de 20 mensajes (últimos 20 y título con "last 20"); cuerpo de más de 2000;
  mensaje multilínea; fecha local.
- `useWorkOnTask`: tarea con rama → `checkout`; sin rama → `createBranch` + `task.update`;
  rama local existente sin guardar → `checkout` + `task.update`; ya en la rama → sin git;
  sin carpeta → sin git, pestaña con prompt sin `Branch:`; error → fila, Open anyway abre
  con la rama actual en el prompt, Cancel limpia; doble `start` → una pestaña; el prompt
  llega a `terminal.open`.
- `TaskDetail`: `Preparing…` deshabilitado mientras corre; fila de error con sus dos botones.

Desktop (Go):

- `TerminalOpen` con prompt: archivo `0600` con el contenido exacto, `Input` por CLI
  (posicional, `-i`, `--prompt`), ruta con espacios y comilla simple bien citada, CLI no
  instalada (instalación + aviso), Shell (aviso, sin `Input`), `taskID` inválido rechazado,
  archivo borrado al terminar la pestaña.
- Un test con un shell real que ejecuta lo que escribe el bridge con un binario de prueba que
  imprime su primer argumento, y verifica que comillas, `$`, backticks y saltos de línea
  llegan intactos.

## Terminado cuando

- Los tests de desktop y frontend pasan; `tsc`, lint y `go vet` limpios.
- En la app real: Work on this en una tarea sin rama crea `task-N-<slug>`, la guarda en la
  tarea y abre la CLI con el prompt; en una tarea con rama cambia a ella; con cambios que
  chocan muestra la fila de error y Open anyway funciona.
- `shared/api.md` y los docs están actualizados en la misma rama.

# Fase 12 · Revisión de código dentro de teamup

Spec de la fase 12 de `docs/ROADMAP.md` ("Revisión de código"). Las decisiones abiertas
quedan cerradas así:

- La PR es **propia de teamup**, no de GitHub: un op nuevo la crea, el diff se calcula en el
  clone de cada persona y el merge se hace fuera de teamup (terminal, GitHub, GitLab…).
- Toda PR está **ligada a una tarea**; hay a lo sumo una PR abierta por tarea.
- Los **comentarios por línea son mensajes del hilo de la tarea** con un ancla
  (archivo, línea, lado, commit), así el agente los lee con Work on this.
- **Aprobar o pedir cambios** reconvierte `review_decisions` (hoy por archivo y sin uso) a
  una decisión por PR fijada al commit revisado.
- La revisión vive en una **vista nueva, Reviews**, en el riel.
- Antes de Reviews la fase unifica **los botones de toda la app** en un componente `Button`
  y rediseña el **panel Git** al estilo Orca (botón de acción partido con menú), porque
  Reviews y el botón Open PR se apoyan en los dos.

Toca server (migración, ops, eventos), [`shared/api.md`](../../../shared/api.md),
[`shared/entities.md`](../../../shared/entities.md), desktop (`gitsvc` y bridge) y frontend.

## Contexto

- **`pull_requests`** existe en entities, store, snapshot y frontend (el panel Git lista las
  PRs no mergeadas y `openPr` abre la tarea), pero ningún op la escribe: hoy siempre está
  vacía. Columnas: `id`, `workspace_id`, `number`, `title`, `state` (`PrState` =
  `open | draft | merged`), `author_id`, `task_id`.
- **`review_decisions`** (`file_path`, `commit_sha`, `decision` `accepted|rejected`,
  `actor_id`, `note`) se escribe con `review.decide`, que deriva el evento `file.reviewed`.
  El frontend tiene la acción `review-file`, sin uso desde el R4.
- **`messages`** no tiene payload: `thread_id`, `author_id`, `author_kind`, `body`,
  `created_at`, `edited_at`. El hilo de una tarea es el `thread` de `kind = task` y
  `subject_id` = id de la tarea.
- **Números por workspace.** `task.create` no lleva el `seq` en el payload: el server
  (`NextTaskSeq`) y el `apply` del frontend calculan cada uno máximo + 1, y como los ops se
  aplican en orden de `seq` los dos coinciden. El número de la PR sigue el mismo camino.
- **Hilo de la tarea.** Su id es `thread-task-<taskId>` (`taskThreadId` en
  `store/selectors.ts`), pero hoy nadie lo crea y el detalle de la tarea no muestra
  conversación: el prompt de Work on this siempre sale sin mensajes. Esta fase lo crea con el
  primer mensaje y le da un bloque en la tarea.
- **Lotes atómicos.** Un `POST mutations` se aplica en una sola transacción (con
  `select … for update` del workspace en Postgres) y un op con un `id` ya aplicado devuelve
  el original sin aplicarse de nuevo, aunque lo mande otra persona.
- **`git.push`** (6c) llega del desktop por cada push leído del reflog, con `branch` y
  `headSha`; deriva `git.pushed` ligado a la tarea con esa rama.
- **Git en el desktop.** `gitsvc.Service` ya tiene `Diff(ctx, path, from, to)` (diff propio
  por líneas, devuelve `DiffLine` con `oldLine`/`newLine`), `Fetch`, e `isAncestor`
  (privado, en `pushes.go`). Cada método nuevo del bridge va en `Bridge`, en `shell.Methods`
  (`bridgeshim.go`) y en `TestMethodSetMatchesBridgeApi`; el frontend lo declara en
  `client/bridgeClient.ts` y en `GitPort` (`client/types.ts`), y `test/fakeClient.ts` lo
  simula.
- **Work on this** (fase 11) arma el prompt en `frontend/src/lib/taskPrompt.ts` con título,
  descripción, checklist y los últimos 20 mensajes del hilo.
- **Vistas.** `View` = `terminal | overview | tasks | team | database | settings`; el riel
  (`Rail.tsx`) las lista, el sidebar (`Sidebar.tsx`) muestra lo de la vista actual, las vistas
  solo componen y los componentes viven en `shared/components`.
- **Botones.** No hay componente compartido. Conviven `.btn` (`primary`, `danger`),
  `.link-btn`, `.pill` (radio `99px`), menús con radio `4px` y botones sueltos con radios de
  `4px` a `10px`; algunos no centran el texto o lo cortan. El panel Git (`GitPanel`,
  `BranchPicker`, `SyncControls`, `ChangesPanel`) tiene Pull y Push sueltos y el commit al
  final de la lista de cambios. `docs/PENDIENTES.md` ya anota "las vistas de git se ven mal".

## Objetivo

1. Una persona con la rama de su tarea pusheada abre una PR desde la tarea o el panel Git.
2. Sus compañeros la ven en Reviews ("Needs your review"), leen el diff contra la base,
   comentan líneas y aprueban o piden cambios.
3. El autor (o su agente, vía Work on this) lee los comentarios y la decisión en el hilo de
   la tarea, pushea de nuevo, y las decisiones viejas quedan marcadas como "versión anterior".
4. Cuando la rama se mergea fuera de teamup, el desktop lo detecta y marca la PR `merged` y
   la tarea `completed`.
5. Todos los botones de la app tienen la misma forma, con el texto entero y centrado.

## Diseño

### Botones: `shared/components/Button.tsx`

Un solo componente para todo lo clickeable con forma de botón:

```ts
type ButtonProps = {
  variant?: 'default' | 'primary' | 'danger' | 'ghost' // default: 'default'
  size?: 'sm' | 'md'                                  // 24px / 28px de alto; default 'md'
  icon?: ReactNode                                    // ícono a la izquierda del texto
  iconOnly?: boolean                                  // cuadrado; exige aria-label
} & ButtonHTMLAttributes<HTMLButtonElement>
```

- Forma única: rectángulo con radio `6px`, alto fijo por tamaño, `display: inline-flex`,
  `align-items: center`, `justify-content: center`, `gap: 6px`, `white-space: nowrap`,
  padding horizontal `10px` (`md`) / `8px` (`sm`). El ancho crece con el texto; nunca lo
  corta. `iconOnly` es cuadrado (24 o 28 px).
- `default`: fondo `--bg-2`, borde `--line`. `primary`: fondo claro y texto oscuro (como
  "Crear PR" de Orca). `danger`: texto rojo, borde rojo tenue. `ghost`: sin fondo ni borde
  hasta el hover.
- `disabled`: opacidad 0.5, sin hover.
- **Regla:** todo lo clickeable con forma de botón es este rectángulo. Lo redondo queda solo
  para lo que no se clickea como botón: avatares, puntos de presencia, chips de etiqueta,
  estado y prioridad. Los filtros `.pill` de Tasks pasan a `Button` `sm`.
- Se reemplazan `.btn`, `.link-btn` y los botones sueltos con estilo propio en todas las
  vistas, menús y diálogos. Las filas de lista (`side-row-main`, filas del explorer, ítems de
  menú) no son botones en este sentido y no cambian de forma; los ítems de menú pasan a radio
  `6px`. Se borran las reglas CSS que quedan sin uso.

### Panel Git estilo Orca

De arriba abajo:

1. **Cabecera:** `Button` `primary` `sm` "Open PR" con ícono (habilitado cuando la rama
   actual es la `branch` de una tarea sin PR abierta y no es la base; si no, oculto); a la
   derecha, Fetch como `iconOnly`.
2. **Rama:** `BranchPicker` como hoy, y debajo `→ origin/<upstream>` con `↑N ↓N`.
3. **Mensaje:** textarea de mensaje de commit arriba de la lista de cambios (sale de abajo).
4. **Botón partido** a todo el ancho: acción sugerida + chevron con menú.
   - Acción sugerida, en este orden: hay cambios seleccionados y mensaje → **Commit**; hay
     commits sin publicar → **Push** (o **Publish branch** sin upstream); `↓N > 0` →
     **Pull**; si no → **Fetch**.
   - Menú, en grupos separados: *Commit*, *Commit & Push* · *Push*, *Publish branch*,
     *Open PR* · *Pull*, *Fetch*. Lo que no aplica sale deshabilitado con un subtítulo corto
     del motivo ("Nothing to commit", "Sync first", "No upstream", "Already has a PR").
   - Sin Force push ni rebase: lo destructivo va a la terminal, como en 6b.
5. **Cambios:** la lista de hoy (`ChangesPanel`) sin el commit al final.
6. **Pull requests:** la lista de hoy, que ahora abre Reviews.

`useGitActions` no cambia de contrato; *Commit & Push* es commit y, si sale bien, push.

### Modelo de datos (migración `00009_pull_request_review.sql`)

`pull_requests` suma:

| Column | Type | Notes |
| --- | --- | --- |
| `branch` | text not null | rama de la PR |
| `base` | text not null | rama destino |
| `head_sha` | text not null | último commit conocido de `branch` en origin |
| `created_at` / `updated_at` | timestamptz not null | |

`PrState` suma `closed`. Índice único parcial `(task_id) where state in ('open','draft')`:
una PR abierta por tarea. `task_id` sigue nulo en la columna (`on delete set null`): si se
borra la tarea la PR queda huérfana y de solo lectura, pero `pr.create` lo exige.

`review_decisions` suma `pr_id text fk -> pull_requests.id on delete cascade` (nulo en las
filas viejas) y `file_path` pasa a nulo. Índice `(pr_id, actor_id, created_at desc)`. Las
filas nuevas siempre llevan `pr_id` y nunca `file_path`.

`messages` suma `anchor_file text`, `anchor_line integer`, `anchor_side text`
(`old | new`) y `anchor_sha text`, todos nulos; check: los cuatro juntos o ninguno. En el wire
viajan como `anchor?: { filePath, line, side, commitSha }`.

La SQLite del desktop guarda el snapshot y los ops como JSON: no cambia.

### Ops (`shared/api.md`)

| Op | Entity | Payload |
| --- | --- | --- |
| `pr.create` | pullRequest | `taskId`, `title`, `branch`, `base`, `headSha`, `draft?` (el server agrega `number`) |
| `pr.update` | pullRequest | `title?`, `state?` |
| `review.decide` | reviewDecision | `prId`, `commitSha`, `decision`, `note?` (reemplaza a `filePath`) |
| `message.create` | message | suma `anchor?` |

Reglas:

- **`pr.create`:** actor `user` con escritura en el workspace; la tarea existe y no tiene PR
  `open`/`draft`; `title` 1-200 caracteres tras trim; `branch` y `base` no vacíos y
  distintos; `headSha` hex minúscula de 40. Otro caso: `invalid` (`forbidden` si falta el
  permiso). `number` = máximo del workspace + 1, calculado por el server y por el `apply`
  del frontend como el `seq` de las tareas (no viaja en el payload); `state` = `draft` si
  `draft`, si no `open`; `author_id` = actor.
- **`pr.update`:** `title` y el paso `open ↔ draft` y `→ closed` los puede hacer el autor o
  un admin del proyecto (`forbidden` si no). `→ merged` lo puede mandar cualquier miembro con
  escritura (es lo que manda la detección). Desde `merged` o `closed` no hay transición:
  `invalid`. Dos desktops que detectan el mismo merge no chocan porque la detección usa ids
  de op fijos (`pr-merged-<prId>` y `pr-merged-<prId>-task`): el segundo lote es una
  repetición y el server devuelve el primero.
- **`review.decide`:** la PR existe y está `open`; el actor no es el autor (`forbidden`);
  `commitSha` hex de 40; `note` obligatoria si `decision = rejected`. Cuenta la última
  decisión de cada revisor.
- **`message.create` con `anchor`:** el hilo es de `kind = task` y su tarea tiene una PR (de
  cualquier estado); `line >= 1`; `side` es `old` o `new`; `commitSha` hex de 40; si falta
  un campo, `invalid`.
- **`git.push`:** sin cambios en su validación; además, si `branch` es la `branch` de una PR
  `open`/`draft` del workspace, el server le pone `head_sha = headSha` y `updated_at`.

Cada op cambia una sola entidad. Los efectos sobre otras entidades los manda el frontend en
el **mismo** `POST mutations`, como ops comunes:

- `pr.create` va con `task.update { status: 'review' }`.
- `pr.update { state: 'merged' }` va con `task.update { status: 'completed' }`.
- `review.decide` va con un `message.create` en el hilo de la tarea: "Approved" o
  "Requested changes: <note>".
- El primer `message.create` en el hilo de una tarea va precedido de
  `thread.create { kind: 'task', subjectId: <taskId>, visibility: 'team' }` con
  `entityId` = `thread-task-<taskId>`.

Eventos derivados (Activity, Overview): `pr.opened` ("opened PR #N “título”"), `pr.merged`,
`pr.closed` y `pr.reviewed` ("approved PR #N" / "requested changes on PR #N"), todos con
`taskId`. `file.reviewed` deja de derivarse.

### Desktop: `gitsvc` y bridge

Métodos nuevos (bridge y `GitPort`):

```ts
type PrFile = { path: string; kind: 'modified' | 'added' | 'deleted'; additions: number | null; deletions: number | null }
type PrCompare = { mergeBase: string; headSha: string; files: PrFile[] }

compare(base: string, branch: string): Promise<PrCompare>
defaultBase(): Promise<string>
isMerged(headSha: string, base: string): Promise<boolean>
```

- **`compare`** no hace fetch (la UI lo pide antes). Resuelve `origin/<base>` y
  `origin/<branch>`, calcula `git merge-base` y lista los archivos con
  `git diff --numstat` y `--name-status` entre `mergeBase` y `headSha`, sin detectar
  renombres (`--no-renames`: un renombre es baja + alta). Binarios: `additions` y
  `deletions` en `null`. Orden por ruta.
- **Diff de un archivo:** el `diff(path, mergeBase, headSha)` existente.
- **`defaultBase`:** la rama de `refs/remotes/origin/HEAD`; si no existe, `main` si existe
  `origin/main`, si no `master`; si no, `''`.
- **`isMerged`:** `git merge-base --is-ancestor <headSha> origin/<base>`; `false` si el sha
  no existe en el clone.
- Errores nuevos: `branch_not_pushed` (no existe `origin/<branch>`), `unknown_ref` (no
  existe `origin/<base>`).

**Detección de merge.** Después de cada `fetch` y de cada `sync` que el frontend ya corre,
para cada PR `open`/`draft` del workspace activo con `isMerged(head_sha, base)` el frontend
manda `pr.update { state: 'merged' }` + `task.update { status: 'completed' }`. Detecta merge
commit y fast-forward; squash y rebase cambian el sha y no se detectan: para eso está
**Mark merged**.

### Frontend

**Store.** `Entities.pullRequests` y `reviewDecisions` ganan los campos nuevos; `apply`
aplica `pr.create`, `pr.update` y el nuevo `review.decide` (optimista y del server);
`Message` gana `anchor`. Selectores: PR de una tarea, decisiones vigentes por revisor (la
última de cada uno, con `stale = commitSha !== pr.headSha`), *Needs your review* (PRs `open`
de las que no soy autor y sin decisión mía sobre `headSha`) y comentarios anclados por PR.
Se borran la acción `review-file` y el código de decisión por archivo.

**Vista Reviews** (`View` suma `reviews`; riel entre Tasks y Team; `openPr(number)` abre
esta vista con la PR):

- **Sidebar:** secciones *Needs your review*, *Open*, *Draft* y *Done* (merged y closed,
  colapsada por defecto). Fila: `#N título`, autor y cantidad de comentarios.
- **Cabecera:** `#N título` (editable inline por el autor o un admin), `branch → base`,
  estado, autor, enlace a la tarea y un chip por revisor (Approved / Changes requested; gris
  con "previous version" si es `stale`). Botones según rol y estado: **Approve**,
  **Request changes** (abre un diálogo con nota obligatoria), **Ready for review** /
  **Convert to draft**, **Mark merged** y **Close** (estos dos piden confirmación).
- **Cuerpo:** al abrir la PR corre `fetch` y `compare(base, branch)`. Lista de archivos con
  `+N −N` (clic lleva al archivo); debajo, el diff unificado de cada archivo (colapsable,
  con el marcado `diff-line` que ya usa `FileView`, más los números de línea). Clic en el número de una línea abre una caja de comentario
  debajo; enviar manda `message.create` con `anchor` (`side = new` para líneas `add`/`ctx`,
  `old` para `del`; `commitSha` = `headSha` actual). Los comentarios anclados al `headSha`
  actual se dibujan bajo su línea con autor, hora y texto.
- **Outdated:** los comentarios anclados a otro commit no se dibujan en el diff; van en un
  bloque *Outdated* arriba de su archivo (o al final si el archivo ya no cambia), con
  `path:line` y el texto.
- **Avisos:** sin carpeta vinculada → `LinkRepo`; `branch_not_pushed` → "Branch not on
  origin" con Push si soy el autor; `unknown_ref` → "Base branch not on origin"; si el
  `headSha` de `compare` difiere del de la PR → "New commits on origin" (solo informa: el
  diff mostrado es el de origin y los comentarios nuevos se anclan a ese sha); otro error →
  el mensaje de git con **Retry**. PR huérfana (tarea borrada) → solo lectura.

**Tarea.** El detalle suma un bloque **Conversation** con los mensajes del hilo de la tarea
(autor, hora, texto) y una caja para escribir (⌘↩ envía). El detalle muestra una tarjeta de su PR (`#N`, estado, chips de revisores) que
abre Reviews, o el botón **Open PR** si la tarea tiene `branch` y no tiene PR abierta. Los
mensajes anclados del hilo muestran un chip `path:line` que abre Reviews en esa línea.

**Diálogo Open PR** (desde la tarea o el panel Git): título (default: el de la tarea), base
(default: `defaultBase()`, editable entre las ramas de origin) y "Create as draft". Si
`origin/<branch>` no existe ofrece **Push** antes; `headSha` se lee de `origin/<branch>`
tras el fetch.

**Work on this.** `TaskPromptInput` suma `review?` y `messages[].anchor?`. Si la tarea
tiene una PR `open`/`draft`, el prompt agrega, antes de la conversación:

```
## Review (PR #N, <branch> → <base>)
- <revisor>: changes requested — <note>   (o: approved; "(previous version)" si es stale)
- src/x.go:42 — <autor>: <texto>          (comentarios anclados al headSha actual)
```

y los mensajes anclados de la conversación llevan su `path:line` delante del texto.

## Errores y bordes

- Dos personas abren PR para la misma tarea a la vez: la segunda recibe `invalid` por el
  índice único y la UI muestra la PR que ganó.
- El autor borra la rama en origin: `compare` da `branch_not_pushed`; la PR sigue y se
  puede cerrar.
- Rename o archivo binario: baja + alta / "Binary file", sin comentarios por línea.
- Diff grande: se reusa el tope de `diff`; archivos con más de 2000 líneas de diff se
  muestran colapsados con "Show diff".
- `isMerged` corre solo con carpeta vinculada; sin ella no se detecta nada.
- Roles sin escritura ven Reviews y comentarios, sin botones ni cajas de comentario.

## Tests

- **Server (`ops`):** `pr.create` (número, estado inicial, PR abierta duplicada, sha
  inválido, `forbidden`); `pr.update` (permisos, transiciones, `merged` repetido);
  `review.decide` (autor rechazado, PR no `open`, nota obligatoria); `message.create` con
  ancla (hilo sin PR, ancla incompleta, `side` inválido); `git.push` actualiza `head_sha`;
  eventos derivados.
- **Store:** `memstore` y `pgstore` pasan `storetest` con PRs, decisiones por PR, mensajes
  con ancla y la unicidad de PR abierta por tarea; snapshot con los campos nuevos.
- **Desktop (`gitsvc`, repos temporales):** `compare` (alta, baja, modificación, binario,
  rama no pusheada, base inexistente); `isMerged` (merge commit, fast-forward, squash no
  detectado, sha desconocido); `defaultBase`; bridge y `TestMethodSetMatchesBridgeApi`.
- **Frontend:** `Button` (variantes, tamaños, `iconOnly` exige `aria-label`, clases de
  centrado y `nowrap`); botón partido de Git (acción sugerida por estado, menú con
  deshabilitados y motivo); `apply` de los ops nuevos; selectores (*Needs your review*,
  `stale`); Reviews (comentario inline, Outdated, avisos, botones por rol); diálogo Open PR;
  detección de merge; `taskPrompt` con bloque Review.
- **Manual al cierre:** rebuild del frontend y relanzar el desktop; con dos usuarios: abrir
  PR, comentar una línea, pedir cambios, push nuevo (decisión pasa a "previous version"),
  aprobar, merge en la terminal y detección.

## Orden de trabajo

1. `Button` y reemplazo en toda la app.
2. Panel Git estilo Orca.
3. Migración, entities, store (`memstore`, `pgstore`, `storetest`).
4. Ops, validaciones y eventos en el server; `shared/api.md`.
5. `gitsvc` (`compare`, `defaultBase`, `isMerged`) y bridge.
6. Frontend: tipos, `apply`, selectores; borrar `review-file`.
7. Hilo de la tarea (Conversation), diálogo Open PR y tarjeta de PR en la tarea.
8. Vista Reviews (sidebar, cabecera, diff, comentarios, Outdated, avisos).
9. Detección de merge.
10. Work on this con bloque Review.
11. `docs/ROADMAP.md` y `docs/PENDIENTES.md`.

## Fuera de alcance

Crear o sincronizar PRs de GitHub/GitLab, botón Merge, diff lado a lado, resolver hilos de
comentarios, sugerencias de código, revisores asignados o mínimo de aprobaciones,
notificaciones (fase 13), Force push y rebase desde la UI, detección de renombres.

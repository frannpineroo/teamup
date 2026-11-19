# Resúmenes de estado con IA

Estado: diseño (2026-11-19). Rama `feat/resumenes-ia`.

Las marcas **[decisión mía]** son decisiones del diseñador que el usuario no pidió; todo lo demás
lo pidió o confirmó el usuario.

## Por qué

Hoy el Overview muestra worktrees del equipo y tres listas de tareas. Para saber cómo está el
proyecto hay que abrir tareas, hilos y terminales una por una. El usuario quiere un resumen en
lenguaje natural, casi en tiempo real, que combine personas, agentes, ramas, tareas y la
conversación de cada PR. La diferencia con un bot de standup es que teamup sabe qué hacen los
agentes **ahora**: si están trabajando, esperando a una persona, si fallaron o terminaron, y
qué archivos tocaron. Eso no está en GitHub.

Éxito:

1. Abrir el Overview y ver arriba de todo qué necesita atención (un agente esperando, un PR sin
   revisar, una tarea estancada) sin abrir nada más.
2. Cada afirmación del resumen tiene una fuente a la que se puede ir con un clic.
3. El costo se mantiene bajo: no hay llamada al modelo por cada evento, y sin cambios no hay
   llamada.

## Qué hay hoy y qué se reutiliza

- **Equipo = workspace** (el "proyecto" de la UI). No existe `team_id`. Todo lo nuevo lleva
  `workspace_id`, igual que el resto del modelo.
- **Eventos:** todos los cambios llegan como ops (`POST /v1/workspaces/{id}/mutations` o el
  frame WS `mutate`) y pasan por `ops.ApplyBatch`, que los escribe en `oplog` con `seq`. El
  servicio de resúmenes se engancha después del commit de `ApplyBatch`. **No hay tabla de
  eventos nueva**: cada resumen guarda hasta qué `seq` del oplog consumió (`source_seq`) y una
  marca `dirty_at`.
- **Canal en vivo:** el WebSocket por workspace (`internal/ws/hub.go`). Se agrega un frame
  `summary`. El desktop lo reenvía al frontend como evento Wails, igual que `teamup:ops`.
- **Agentes:** `agent_runs` y las ops `agent.run.start/update` existen pero nadie las usa. Se
  reutilizan para que el desktop reporte cada terminal de agente.
- **PRs y su conversación:** no hay integración con la API de GitHub. Los PR existen como
  `pull_requests`, reportados por el cliente con ops `pr.*`. "La conversación del PR" son los
  mensajes del hilo de la tarea del PR. Sincronizar comentarios de GitHub queda fuera de alcance.

## Alcance

Dentro:

1. Reporte del estado de cada agente desde el desktop (`agent.run.*`), con diffstat.
2. Migración `00011` y su espejo en memstore, pgstore y storetest.
3. Interfaz `Summarizer`, proveedor Claude y proveedor falso.
4. Servicio de resúmenes: marcado de desactualizado, debounce, entrada incremental, cache por
   hash, validación de fuentes, guardado, items de atención.
5. Endpoints de lectura y frame WS `summary`.
6. Tarjeta "Team summary" en el Overview, con cache local en SQLite.
7. Tests y QA de punta a punta con el proveedor falso.

Fuera: alertas de superposición entre ramas (la tabla de atención queda lista para recibirlas),
gráficos nuevos, varios modelos, sincronización de comentarios de GitHub, extractos de las
sesiones de los agentes (el usuario eligió **solo metadatos**: el contenido de
`~/.claude/projects` y `~/.codex/sessions` sigue sin salir del equipo).

## Tres niveles de resumen

| Nivel | `scope` | `subject_id` | Se arma con |
| --- | --- | --- | --- |
| Agente | `agent` | id del agent run | estado del run, CLI, tarea, rama, diffstat, duración, ops del run |
| Rama | `branch` | nombre de la rama | tareas con esa rama, su PR, mensajes del hilo, `git.push`, runs en esa rama |
| Equipo | `team` | id del workspace | **solo** los resúmenes de rama y agente vigentes, más las señales (abajo) |

- **Agente:** una línea sobre qué hace y su estado. El estado no lo decide el modelo, sale del
  run (ver mapeo abajo); el modelo solo escribe la frase.
- **Rama:** qué cambió, estado del PR, qué falta.
- **Equipo:** un titular y la lista "necesita atención", más uno o dos bullets.

Una rama existe para los resúmenes si al menos una tarea, PR o agent run del workspace la
nombra. Las tareas sin rama no tienen resumen propio; aparecen en el resumen del equipo solo a
través de las señales. **[decisión mía]**

### Estado de un agente

El desktop ya distingue `working`, `waiting` y la salida del proceso. Se mapea a
`AgentRunStatus` sin agregar valores al enum: **[decisión mía]**

| En la UI | `AgentRunStatus` | Cuándo |
| --- | --- | --- |
| Working | `running` | `terminal:state` = `working` |
| Waiting for you | `paused` | `terminal:state` = `waiting` (terminó el turno y espera input) |
| Blocked | `failed` | el proceso salió con código distinto de 0 |
| Done | `succeeded` | el proceso salió con código 0 |
| Closed | `cancelled` | el usuario cerró la pestaña con el agente vivo |

## Señales deterministas

El servidor calcula hechos que el modelo no tiene que adivinar y los pone en la entrada de cada
resumen: **[decisión mía]**

- `agent_waiting`: run en `paused` hace más de 2 minutos.
- `agent_blocked`: run en `failed`.
- `pr_unreviewed`: PR `open` sin `review_decisions` hace más de 24 horas.
- `task_stalled`: tarea `in_progress` o `review` sin ninguna op hace más de 3 días.

Los umbrales son constantes en el paquete, no configuración. El modelo arma el texto de
"necesita atención" y la severidad a partir de estas señales y de los resúmenes. Si el modelo
omite una señal `agent_waiting` o `agent_blocked`, el servidor la agrega igual con un texto
genérico ("Agent is waiting for input"), para que un agente parado nunca quede fuera de la
lista. **[decisión mía]**

## Salida estructurada y validación de fuentes

El proveedor pide salida JSON con schema (structured outputs). Forma de la salida:

```json
{
  "headline": "string",
  "bullets": [{ "text": "string", "source": { "type": "task", "id": "..." } }],
  "needsAttention": [
    { "kind": "agent_waiting", "reason": "string", "severity": "high",
      "source": { "type": "agent_run", "id": "..." } }
  ]
}
```

- `needsAttention` solo existe en el nivel equipo.
- `source.type` ∈ `agent_run`, `branch`, `pr`, `message`, `task`.
- `kind` ∈ `agent_waiting`, `agent_blocked`, `pr_unreviewed`, `task_stalled`. Cuando lleguen las
  alertas de superposición se agrega `branch_overlap` sin cambiar nada más.
- `severity` ∈ `low`, `medium`, `high`.

Antes de guardar, el servidor verifica cada fuente en el workspace: la tarea, el PR, el mensaje o
el agent run existen con ese id, o la rama existe (regla de arriba). Un bullet o un item con una
fuente que no existe, un tipo o un `kind` desconocido **se descarta** y se registra con
`slog.Warn("summary: dropped item", "workspace", …, "scope", …, "subject", …, "source", …)`. El
titular no lleva fuente. Si después de validar no queda titular, el resumen queda `failed`.

## Costo: cuándo se llama al modelo

### Desactualizado

Después de cada `ApplyBatch` exitoso, el servicio recibe las ops aplicadas y marca como `stale`
los resúmenes afectados (pone `dirty_at` si estaba vacío):

| Op | Marca |
| --- | --- |
| `agent.run.*` | el agente, y la rama del run si tiene |
| `task.*`, `checklist.*` de una tarea con rama | esa rama |
| `message.*` en el hilo de una tarea con rama | esa rama |
| `pr.*`, `review.decide`, `git.push`, `git.pushed` | la rama del PR o del push |

Las demás ops (labels, hilos de chat, lecturas) no marcan nada. El equipo se marca cuando un
resumen de rama o agente cambia de verdad (después de regenerarse con otro contenido).

`dirty_at` queda en la base: si el servidor se reinicia, al arrancar retoma los resúmenes `stale`.

**Generación inicial:** un proyecto con historial pero sin resumen de equipo no espera a ops
nuevas. La primera lectura de `GET /summaries` sin resumen de equipo marca `stale` los sujetos
vigentes y el equipo, y los genera (el equipo por cascada si hay sujetos; si no hay, solo él). Es
una vez por proyecto: la fila `stale` del equipo hace que las lecturas siguientes, también tras un
reinicio, ya no la disparen. Costo: una tanda de generaciones por proyecto.

### Debounce

- Cada resumen desactualizado se regenera **una vez** 30 segundos después del último evento que
  lo marcó (`TEAMUP_SUMMARY_DEBOUNCE`, por defecto `30s`).
- Si siguen llegando eventos, se regenera igual a los 2 minutos del primero, para que un agente
  muy activo no deje el resumen congelado. **[decisión mía]**
- Un cambio de estado de un agent run (`agent.run.update` con otro `status`) regenera ese agente
  sin esperar el debounce.
- El equipo tiene su propio debounce de 30 segundos después de la última regeneración de un
  resumen hijo.
- Como máximo una regeneración a la vez por workspace, y dos llamadas al modelo en paralelo en
  todo el servidor. **[decisión mía]**

### Entrada incremental

Al regenerar un resumen de agente o rama, la entrada es:

1. El resumen anterior (titular y bullets con fuentes), si existe.
2. Las ops relevantes del sujeto con `seq > source_seq`, como máximo las últimas 200.
3. Los hechos actuales del sujeto: estado de tareas y PR, estado y diffstat del run, señales.

Nunca el historial completo. Al guardar, `source_seq` pasa a ser el `seq` más alto consumido.

### Cache por hash

`input_hash` = SHA-256 del JSON canónico (claves ordenadas, sin horas de generación) de los
hechos actuales más el `seq` de la última op relevante. Antes de llamar al modelo, si el hash es
igual al guardado, el resumen vuelve a `fresh` sin llamar al modelo. El contenido no cambia;
la UI recibe solo el cambio de estado (frame `summary`), para dejar de mostrar "updating…". Para el
equipo, el hash es el de los resúmenes hijos vigentes y las señales.

## Qué se envía al modelo

Se decide en un solo lugar: `server/internal/summaries/input.go`.

- Por defecto: metadatos y estados de tareas, PRs y runs; texto de los mensajes del hilo de la
  tarea; diffstat (ruta, líneas agregadas y borradas). Nunca código ni diffs.
- `TEAMUP_LLM_SEND_CODE=true` (apagado por defecto) agrega el `patch` del run cuando el desktop lo
  manda. El servidor anuncia la opción en el frame `welcome` (`features.summarySendCode`) y el
  desktop solo adjunta el patch cuando está en `true`, recortado a 20 KB. **[decisión mía]**
- Los nombres de personas se envían como nombre visible, no email. **[decisión mía]**

## Proveedor de modelo

```go
type Summarizer interface {
    Summarize(ctx context.Context, req Request) (Result, error)
}
// Request: Scope, Input (JSON), Schema (JSON schema de la salida).
// Result:  Output (JSON), Model, TokensIn, TokensOut.
```

- `anthropic`: SDK oficial de Go (`anthropic-sdk-go`), Messages API con
  `output_config.format` de tipo JSON schema. Modelo `TEAMUP_LLM_MODEL`, por defecto
  `claude-opus-5-5`, con esfuerzo `low` porque es un resumen corto. **[decisión mía]** Para bajar
  el costo se puede poner `claude-haiku-5-5` sin tocar código.
- `fake`: determinista, sin red. Arma la salida a partir de la entrada y cuenta llamadas. Los
  tests pueden pedirle que devuelva una fuente inventada.
- Configuración: `TEAMUP_LLM_PROVIDER` (`anthropic` | `fake`; vacío = resúmenes apagados),
  `TEAMUP_LLM_API_KEY` (obligatoria con `anthropic`). Van a `.env.example` con valor vacío.
- Con los resúmenes apagados no se marca ni se genera nada, y los endpoints responden vacío.

Un error del proveedor deja el resumen `failed` con el error guardado; se reintenta con el
próximo evento que lo marque. No hay reintentos automáticos. **[decisión mía]**

## Modelo de datos (migración `00011_summaries.sql`)

### `agent_runs` (cambios)

Hoy exige `agent_id` de la tabla `agents`, pero las terminales corren CLIs (Claude Code, Codex)
que no tienen fila en `agents`. Cambios:

| Columna | Cambio |
| --- | --- |
| `agent_id` | pasa a `null` |
| `cli` | nueva, text null: id de `agentcli` (`claude`, `codex`, …) |
| `branch` | nueva, text null |
| `started_by` | nueva, text fk -> users.id null |
| `diffstat` | nueva, jsonb null: `[{path, additions, deletions}]`, máximo 200 archivos |
| `last_activity_at` | nueva, timestamptz null |

`agent.run.start` acepta `agentId` **o** `cli` (uno de los dos es obligatorio), más `taskId?`,
`threadId?`, `branch?`. `agent.run.update` acepta `status`, `error?`, `diffstat?`, `patch?`. El
servidor valida que la tarea exista en el workspace y que el run pertenezca al workspace. El
`patch` no se guarda en la tabla: solo viaja en el oplog y se usa como entrada. **[decisión mía]**

### `summaries`

| Columna | Tipo | Notas |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk | cascade |
| `scope` | text not null | `agent` \| `branch` \| `team` |
| `subject_id` | text not null | run id, nombre de rama o workspace id |
| `headline` | text not null | |
| `content` | jsonb not null | `{bullets: [{text, source: {type, id}}]}` |
| `status` | text not null | `fresh` \| `stale` \| `failed` |
| `input_hash` | text null | |
| `source_seq` | bigint not null default 0 | último `seq` del oplog consumido |
| `dirty_at` | timestamptz null | primer evento sin consumir |
| `model` | text null | |
| `tokens_in` / `tokens_out` | integer not null default 0 | |
| `error` | text null | |
| `generated_at` | timestamptz null | hora de la última generación exitosa |

`unique (workspace_id, scope, subject_id)`, `index (workspace_id, status)`.

### `attention_items`

| Columna | Tipo | Notas |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk | cascade |
| `kind` | text not null | ver lista arriba |
| `reason` | text not null | |
| `source_type` / `source_id` | text not null | |
| `severity` | text not null | `low` \| `medium` \| `high` |
| `created_at` | timestamptz not null | |
| `resolved_at` | timestamptz null | |

Índice único parcial `(workspace_id, kind, source_type, source_id) where resolved_at is null`.
Cada regeneración del equipo reemplaza el conjunto abierto: los items que siguen se actualizan,
los nuevos se insertan y los que ya no están se cierran con `resolved_at`. Las futuras alertas de
superposición escriben en la misma tabla con su propio `kind`. **[decisión mía]**

## API

- `GET /v1/workspaces/{id}/summaries` → `{enabled, team, attention, branches, agents}`. `enabled`
  es `false` cuando los resúmenes están apagados en el servidor. `team` es un
  `Summary` o `null`; `attention` son los items abiertos ordenados por severidad.
- `GET /v1/workspaces/{id}/summaries/team`
- `GET /v1/workspaces/{id}/summaries/branches/{branch}` (rama con URL encoding)
- `GET /v1/workspaces/{id}/summaries/agents/{runId}`

`Summary` = `{scope, subjectId, headline, bullets, status, generatedAt, model}`. Lo puede leer
cualquier miembro del workspace.
El `Summary` de un agente trae además `agentStatus` y `taskId`, leídos del `AgentRun` (ver
`shared/api.md`).

Frame WS servidor → cliente: `{"type": "summary", "scope", "subjectId", "status", "generatedAt"}`.
Se envía cuando un resumen se guarda con otro contenido o cambia de estado. El cliente vuelve a
pedir `GET /summaries`; el frame no trae el contenido. **[decisión mía]**

## Desktop

- `termsvc` ya detecta `working` / `waiting` y la salida. Cuando una terminal corre un CLI de
  agente en un worktree del proyecto, el bridge emite por `syncsvc.Mutate` de ese workspace:
  `agent.run.start` al abrirla (con la tarea y la rama del worktree) y `agent.run.update` en cada
  cambio de estado y al salir.
- Diffstat: `git diff --numstat HEAD` más los archivos sin trackear del worktree, calculado en
  cada cambio de estado y cada 2 minutos mientras está `running`. Las actualizaciones que solo
  cambian el diffstat salen como máximo cada 10 segundos. **[decisión mía]**
- `syncsvc` reenvía el frame `summary` como evento Wails `teamup:summary`.
- Bridge `Summaries(workspaceId)` hace el `GET /summaries` y guarda la respuesta en una tabla
  nueva de SQLite, `summaries_cache(workspace_id pk, body, fetched_at)`. Sin red, el Overview
  muestra lo último guardado.

## Overview

Una tarjeta arriba de todo, antes de `TeamWorktrees` y las secciones actuales, que no cambian.
Los textos siguen en inglés, como el resto de la UI. **[decisión mía]**

```
┌ Team summary ─────────────────────── generated 2 min ago ┐
│ Two branches waiting on review; Codex finished login fix │
│                                                          │
│ NEEDS ATTENTION                                          │
│ ● high   Claude on feat/sync is waiting for you   [run]  │
│ ● medium PR #12 open 2 days without review        [PR]   │
│                                                          │
│ BRANCHES                                                 │
│ feat/sync · PR open · 3 files, +120 −14    2 min ago     │
│   Outbox retries added; tests still missing     [task]   │
│ AGENTS                                                   │
│ Claude · Waiting for you · feat/sync       1 min ago     │
└──────────────────────────────────────────────────────────┘
```

- Hora de generación relativa, con la hora exacta en el tooltip. Un resumen `stale` muestra
  "updating…"; uno `failed` muestra la última versión buena y "couldn't update".
- Cada fuente es un enlace: tarea → abre la tarea; PR → la tarea en su PR; mensaje → el hilo en
  ese mensaje; rama → el worktree de esa rama en Desk si existe localmente, si no la tarea;
  agent run → su pestaña de terminal si es local, si no la tarea.
- Sin resumen de equipo generado, el cuerpo dice "Writing the first summary…" si el equipo está
  `stale` (generación inicial en curso), "Couldn't write the first summary" si está `failed` y "Start an agent or link a task to a branch to see a
  summary" si no.
- Con los resúmenes apagados en el servidor la tarjeta no aparece.
- Se actualiza sola con `teamup:summary`, sin recargar.

## Tests

- Validación de fuentes: un bullet con fuente inexistente se descarta y se registra en el log.
- Cache: con la misma entrada, el proveedor falso no recibe llamadas.
- Debounce con reloj falso: varios eventos seguidos producen una sola regeneración; el tope de 2
  minutos; el cambio de estado salta la espera.
- Equipo armado solo desde resúmenes hijos; items de atención que se abren y se cierran.
- storetest para los métodos nuevos (memstore y pgstore).
- Ops `agent.run.*` con los campos nuevos.
- Desktop: una terminal de agente emite start, updates y el cierre.
- Frontend: la tarjeta, "necesita atención" arriba, enlaces y actualización por evento.
- QA de punta a punta con `TEAMUP_LLM_PROVIDER=fake`: un agente cambia de estado, el resumen pasa
  a `stale`, se regenera una vez y el Overview cambia sin recargar.

## Criterios de aceptación

- Con el proveedor falso, al llegar eventos de un agente o una rama el resumen se marca como
  desactualizado, se regenera una sola vez tras el debounce y la UI se actualiza sin recargar.
- Un bullet con una fuente inexistente se descarta y queda registrado en logs.
- Si no cambió la entrada, no hay llamada al modelo.
- El overview muestra el resumen del equipo con "necesita atención" arriba.

## Lo que queda al implementador

Nombres internos de paquetes y funciones, el texto exacto de los prompts del modelo, cómo se
inyecta el reloj en el debounce y la forma de las consultas de pgstore.

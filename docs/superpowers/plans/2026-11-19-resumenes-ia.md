# Resúmenes de estado con IA: plan de implementación

> **Para agentes:** implementar tarea por tarea. Cada tarea: tests primero, código, tests en
> verde, un commit. Pasos con checkbox (`- [ ]`).

**Objetivo:** resúmenes con IA por agente, por rama y del equipo, con fuentes verificadas, en
el Overview y actualizados en vivo.

**Arquitectura:** el desktop reporta cada terminal de agente con `agent.run.*`. Un servicio del
servidor (`internal/summaries`) recibe las ops después de `ApplyBatch`, marca resúmenes como
desactualizados, los regenera con debounce detrás de la interfaz `Summarizer`, valida fuentes,
guarda y avisa por el WS. El frontend pide los resúmenes por el bridge y los muestra en una
tarjeta del Overview.

**Stack:** Go (server y desktop), Postgres + memstore, goose, `anthropic-sdk-go`, SQLite local,
React 19 + vitest.

**Spec:** `docs/superpowers/specs/2026-11-19-resumenes-ia-design.md` (leerla entera antes de cada
tarea; es normativa junto con `shared/api.md` y `shared/entities.md`).

## Restricciones globales

- Equipo = workspace. Todo lleva `workspace_id`. No existe `team_id`.
- Solo metadatos de agentes: nada de `~/.claude/projects` ni `~/.codex/sessions` sale del equipo.
- `store.Store`: todo método nuevo va en memstore **y** pgstore y se prueba en `storetest`.
- Migración nueva `server/migrations/00011_summaries.sql`; no editar migraciones anteriores.
- Cada cambio de esquema u op se refleja en `shared/entities.md` / `shared/api.md` en la misma
  tarea.
- Config nueva en `.env.example` con valor vacío: `TEAMUP_LLM_PROVIDER`, `TEAMUP_LLM_API_KEY`,
  `TEAMUP_LLM_MODEL`, `TEAMUP_LLM_SEND_CODE`, `TEAMUP_SUMMARY_DEBOUNCE`. Nunca un valor real.
- Valores fijos: debounce `30s`, tope `2m`, máximo 200 ops por entrada, 200 archivos de diffstat,
  patch recortado a 20 KB, 2 llamadas al modelo en paralelo, una regeneración a la vez por
  workspace. Umbrales: `agent_waiting` 2 min, `pr_unreviewed` 24 h, `task_stalled` 3 días.
- Modelo por defecto `claude-opus-5-5`, esfuerzo `low`.
- Textos de UI en inglés. Comentarios de código en inglés.
- Commit solo con tests en verde en el mismo comando (`go test ./... && git commit …`).

## Foco de revisión

1. Rama con `/` en el nombre (`feat/sync`) en `GET …/summaries/branches/{branch}`: debe resolver
   la rama completa, no 404.
2. Servidor reiniciado con resúmenes `stale` en la base: al arrancar se regeneran, sin esperar a
   un evento nuevo.
3. El proveedor falla o tarda (timeout 60 s): el resumen queda `failed`, la UI sigue mostrando la
   última versión buena con "couldn't update".
4. `agent.run.update` con el id de un run de otro workspace: se rechaza con `ErrInvalid`.
5. Workspace sin ramas ni agentes: no se llama al modelo y la tarjeta muestra "Start an agent or link a task to a branch to see a summary" (con el equipo `stale`: "Writing the first summary…"; `failed`: "Couldn't write the first summary").

Cada punto tiene su test en la tarea dueña (marcado **[foco N]**).

---

### Task 1: Datos (migración, dominio, store)

**Archivos:**
- Crear: `server/migrations/00011_summaries.sql`
- Modificar: `server/internal/domain/entities.go`, `server/internal/domain/enums.go`,
  `server/internal/store/store.go`, `server/internal/store/memstore/*.go`,
  `server/internal/store/pgstore/*.go`, `server/internal/store/storetest/storetest.go`,
  `shared/entities.md`

**Interfaces producidas:**
- `domain.SummaryScope` (`agent`, `branch`, `team`), `domain.SummaryStatus` (`fresh`, `stale`,
  `failed`), `domain.AttentionKind` (`agent_waiting`, `agent_blocked`, `pr_unreviewed`,
  `task_stalled`), `domain.Severity` (`low`, `medium`, `high`), `domain.SourceType` (`agent_run`,
  `branch`, `pr`, `message`, `task`). Todos con `Valid() bool`.
- `domain.SummarySource{Type SourceType; ID string}`, `domain.SummaryBullet{Text string; Source SummarySource}`.
- `domain.Summary{ID, WorkspaceID string; Scope SummaryScope; SubjectID, Headline string; Bullets []SummaryBullet; Status SummaryStatus; InputHash *string; SourceSeq int64; DirtyAt *time.Time; Model *string; TokensIn, TokensOut int; Error *string; GeneratedAt *time.Time}`.
- `domain.AttentionItem{ID, WorkspaceID string; Kind AttentionKind; Reason string; Source SummarySource; Severity Severity; CreatedAt time.Time; ResolvedAt *time.Time}`.
- `domain.AgentRun` gana `CLI *string`, `Branch *string`, `StartedBy *string`, `Diffstat []DiffstatEntry`, `LastActivityAt *time.Time`; `AgentID` pasa a `*string`. `domain.DiffstatEntry{Path string; Additions, Deletions int}`.
- `store.SummaryKey{Scope domain.SummaryScope; SubjectID string}`.
- Métodos de `store.Store`:
  - `GetSummary(ctx, workspaceID string, key SummaryKey) (*domain.Summary, error)` (`ErrNotFound` si no hay)
  - `PutSummary(ctx, s *domain.Summary) error` (upsert por workspace+scope+subject)
  - `ListSummaries(ctx, workspaceID string) ([]domain.Summary, error)`
  - `MarkSummariesStale(ctx, workspaceID string, keys []SummaryKey, at time.Time) error` (crea la fila `stale` con headline vacío si no existe; no pisa un `dirty_at` existente)
  - `ListStaleSummaries(ctx) ([]domain.Summary, error)` (todos los workspaces)
  - `ListOpenAttention(ctx, workspaceID string) ([]domain.AttentionItem, error)` (severidad desc)
  - `ReplaceOpenAttention(ctx, workspaceID string, items []domain.AttentionItem, now time.Time) error`
  - `ListAgentRuns(ctx, workspaceID string) ([]domain.AgentRun, error)`

- [ ] **Paso 1: tests en `storetest`:** `TestSummaryUpsertAndGet`, `TestMarkStaleCreatesAndKeepsDirtyAt` (dos marcas: `DirtyAt` queda en la primera hora), `TestListStaleAcrossWorkspaces`, `TestReplaceOpenAttention` (A,B abiertos → reemplazo por B,C: A con `ResolvedAt` = now, B sigue con su `CreatedAt`, C nuevo), `TestAgentRunNullableAgentAndNewFields`.
- [ ] **Paso 2:** `cd server && go test ./internal/store/...` → FAIL (métodos no definidos).
- [ ] **Paso 3:** migración (columnas y tablas exactas de la spec, `-- +goose Down` que revierte), tipos de dominio, memstore, pgstore. Actualizar `shared/entities.md`: sección "Agent runs" (quitar "phase 6 scaffolding"/"unused"), secciones nuevas "Summaries" y "Attention items", enums nuevos en la tabla de enums.
- [ ] **Paso 4:** `go test ./internal/store/...` en verde, y con `TEAMUP_TEST_DB_URL` para pgstore.
- [ ] **Paso 5:** commit `feat(summaries): add summaries, attention items and agent run fields`.

### Task 2: Ops `agent.run.*` con los campos nuevos

**Archivos:** `server/internal/ops/agent.go`, `server/internal/ops/events.go`,
`server/internal/ops/agent_test.go` (crear si no existe), `shared/api.md` (tabla de ops, líneas
~379-380).

**Interfaces:**
- Consume: `domain.AgentRun` de la Tarea 1.
- Produce: payload `agent.run.start` = `{agentId?, cli?, taskId?, threadId?, branch?}`;
  `agent.run.update` = `{status, error?, diffstat?, patch?}`. `StartedBy` = actor de la op.
  `LastActivityAt` = `now` en cada update.

- [ ] **Paso 1: tests:** `TestAgentRunStartWithCLI` (sin agentId, con cli → run `running`, `CLI`, `Branch`, `StartedBy`), `TestAgentRunStartNeedsAgentOrCLI` (ninguno → `ErrInvalid`), `TestAgentRunStartUnknownTask` (`ErrInvalid`), `TestAgentRunUpdateDiffstat` (guarda diffstat, recorta a 200 entradas), `TestAgentRunUpdateOtherWorkspace` **[foco 4]** (`ErrInvalid`), `TestAgentRunUpdatePatchNotStored` (el patch no queda en `AgentRun`).
- [ ] **Paso 2:** `go test ./internal/ops/ -run AgentRun` → FAIL.
- [ ] **Paso 3:** implementar; `events.go` deja de suponer `AgentID` no nulo (el actor del evento es el usuario si no hay agentId).
- [ ] **Paso 4:** `go test ./...` en verde.
- [ ] **Paso 5:** commit `feat(ops): agent runs from CLI terminals with diffstat`.

### Task 3: Proveedor de modelo y config

**Archivos:**
- Crear: `server/internal/summaries/provider.go`, `fake.go`, `anthropic.go`, `schema.go`,
  `provider_test.go`
- Modificar: `server/internal/config/config.go` (+ test), `.env.example`, `server/go.mod`

**Interfaces producidas:**
```go
type Request struct {
    Scope  domain.SummaryScope
    Input  json.RawMessage
    Schema json.RawMessage // OutputSchema(scope)
}
type Result struct {
    Output    json.RawMessage
    Model     string
    TokensIn  int
    TokensOut int
}
type Summarizer interface {
    Summarize(ctx context.Context, req Request) (Result, error)
}
type Output struct {
    Headline       string                 `json:"headline"`
    Bullets        []domain.SummaryBullet `json:"bullets"`
    NeedsAttention []AttentionOut         `json:"needsAttention,omitempty"`
}
type AttentionOut struct {
    Kind     domain.AttentionKind `json:"kind"`
    Reason   string               `json:"reason"`
    Severity domain.Severity      `json:"severity"`
    Source   domain.SummarySource `json:"source"`
}
func OutputSchema(scope domain.SummaryScope) json.RawMessage
func NewFake() *Fake // Calls() int; InjectSource(domain.SummarySource); FailNext(error)
func NewAnthropic(apiKey, model string) Summarizer
```
- Config: `cfg.LLM{Provider, APIKey, Model string; SendCode bool}`, `cfg.SummaryDebounce time.Duration` (default `30s`), `Model` default `claude-opus-5-5`. `Provider == "anthropic"` sin `APIKey` → `Load()` devuelve error.

- [ ] **Paso 1: tests:** `TestFakeDeterministic` (misma entrada → misma salida, `Calls()` cuenta), `TestFakeInjectSource` (la salida incluye un bullet con esa fuente), `TestOutputSchemaTeamHasNeedsAttention` / `…BranchHasNot`, `TestLoadLLMConfig` (defaults, error sin key).
- [ ] **Paso 2:** `go test ./internal/summaries/ ./internal/config/` → FAIL.
- [ ] **Paso 3:** implementar. `anthropic.go`: leer antes `go/claude-api/README.md` del skill claude-api; Messages API con `output_config.format` JSON schema, `effort: low`, timeout 60 s, `max_tokens` 4000, sin `temperature`. Revisar `stop_reason` (`refusal`/`max_tokens` → error). Sin test de red.
- [ ] **Paso 4:** tests en verde; `go build ./...`.
- [ ] **Paso 5:** commit `feat(summaries): summarizer interface, fake and Claude provider`.

### Task 4: Regenerar un resumen (entrada, hash, validación, guardado)

**Archivos:** crear `server/internal/summaries/input.go`, `signals.go`, `validate.go`,
`service.go`, y sus `_test.go`.

**Interfaces:**
- Consume: Store (Tarea 1), `Summarizer`/`Output` (Tarea 3).
- Produce:
```go
type Deps struct {
    Store    store.Store
    Provider Summarizer
    SendCode bool
    Log      *slog.Logger
    Now      func() time.Time
    OnSaved  func(workspaceID string, s domain.Summary) // set by Tarea 5
}
func NewService(d Deps) *Service
// Regenerate builds the input, skips the model when the hash matches, validates and saves.
// changed reports whether headline/bullets/status differ from the stored summary.
func (s *Service) Regenerate(ctx context.Context, workspaceID string, key store.SummaryKey) (changed bool, err error)
func Signals(ctx context.Context, st store.Store, workspaceID string, now time.Time) ([]Signal, error)
type Signal struct { Kind domain.AttentionKind; Source domain.SummarySource; Since time.Time }
```
- Todo lo que entra al modelo se arma en `input.go` (único lugar que mira `SendCode`).
- Equipo: entrada = resúmenes `agent`/`branch` del workspace con `GeneratedAt != nil` + `Signals`. Sin hijos y sin señales → no llama, no guarda **[foco 5]**. Después de validar: agregar items por `agent_waiting`/`agent_blocked` omitidos (reason `"Agent is waiting for input"` / `"Agent exited with an error"`, severity `high`), y `ReplaceOpenAttention`.

- [ ] **Paso 1: tests:**
  - `TestRegenerateDropsUnknownSource`: fake con `InjectSource({task, "nope"})` → bullet ausente en lo guardado; log (handler en buffer) contiene `"summary: dropped item"` y `nope`.
  - `TestRegenerateSkipsModelWhenHashSame`: dos `Regenerate` seguidos sin ops nuevas → `Calls() == 1`, segundo `changed == false`, status `fresh`.
  - `TestRegenerateIncrementalInput`: con resumen previo y `SourceSeq = N`, la entrada contiene el resumen previo y solo ops con `seq > N`; `SourceSeq` queda en el máximo.
  - `TestRegenerateCapsOps`: 250 ops relevantes → la entrada lleva las últimas 200.
  - `TestRegenerateProviderError` **[foco 3]**: `FailNext` → status `failed`, `Error` guardado, `Headline`/`Bullets`/`GeneratedAt` de la versión anterior intactos.
  - `TestTeamUsesOnlyChildSummaries`: la entrada del equipo no contiene textos de mensajes, solo resúmenes hijos y señales.
  - `TestTeamAddsMissingWaitingAgent` y `TestTeamResolvesAttention`.
  - `TestTeamNoActivityNoCall` **[foco 5]**.
  - `TestInputExcludesPatchUnlessSendCode`.
  - `TestSignalsThresholds` (2 min, 24 h, 3 días, con `Now` fijo).
- [ ] **Paso 2:** `go test ./internal/summaries/` → FAIL.
- [ ] **Paso 3:** implementar. Hash: SHA-256 hex de JSON con claves ordenadas de los hechos + último seq relevante (para el equipo: resúmenes hijos + señales).
- [ ] **Paso 4:** en verde.
- [ ] **Paso 5:** commit `feat(summaries): regenerate with incremental input, hash cache and source validation`.

### Task 5: Marcado, debounce y conexión con el servidor

**Archivos:** crear `server/internal/summaries/scheduler.go` (+ test); modificar
`server/internal/ws/hub.go`, `server/internal/api/server.go`, `server/cmd/server/main.go`.

**Interfaces:**
- Consume: `Service.Regenerate` (Tarea 4).
- Produce:
```go
type Clock interface { Now() time.Time; AfterFunc(d time.Duration, f func()) Timer }
type Timer interface { Stop() bool }
func NewScheduler(svc *Service, st store.Store, clock Clock, debounce, maxWait time.Duration) *Scheduler
func (s *Scheduler) Notify(workspaceID string, applied []domain.Op) // marks stale + schedules
func (s *Scheduler) Run(ctx context.Context) error                    // resumes stale on start, blocks until ctx done
```
- `ws.Hub`: campo `OnApplied func(workspaceID string, applied []domain.Op)` llamado dentro de `Broadcast`; método `BroadcastFrame(workspaceID string, frame map[string]any)`. Verificar que los tres llamadores de `ops.ApplyBatch` (`api/workspace.go`, `ws/hub.go`, `api/projects.go`) pasan por `Broadcast`; si alguno no, llamar `OnApplied` ahí.
- Mapeo op → claves según la tabla "Desactualizado" de la spec. Cambio de `status` en `agent.run.update` → regenera ese agente sin espera. Un `Regenerate` con `changed == true` de agente/rama programa el equipo con debounce.
- `main.go`: con `cfg.LLM.Provider != ""`, construye Service + Scheduler, `go scheduler.Run(ctx)`, y pasa `Notify` a `Hub.OnApplied` vía `api.Deps`.

- [ ] **Paso 1: tests (reloj falso):** `TestDebounceSingleRegeneration` (5 eventos en 20 s → 1 llamada a los 30 s del último), `TestMaxWait` (un evento cada 20 s → regenera a los 2 min), `TestStatusChangeSkipsDebounce`, `TestTeamCascade` (regeneración de rama con cambio → equipo 30 s después; sin cambio → no), `TestUnrelatedOpsMarkNothing` (`label.*`), `TestRunResumesStaleOnStart` **[foco 2]**, `TestOnePerWorkspace` (dos claves del mismo workspace no corren a la vez).
- [ ] **Paso 2:** FAIL.
- [ ] **Paso 3:** implementar y cablear.
- [ ] **Paso 4:** `go test ./...` en verde; `go run ./cmd/server` arranca sin `TEAMUP_LLM_PROVIDER` igual que hoy.
- [ ] **Paso 5:** commit `feat(summaries): debounce scheduler wired to applied ops`.

### Task 6: Endpoints y frame WS

**Archivos:** crear `server/internal/api/summaries.go` (+ `summaries_test.go`); modificar
`server/internal/api/server.go` (rutas junto a `/workspaces/{id}/snapshot`), `ws/hub.go`
(`welcome` con `features`), `shared/api.md`.

**Interfaces:**
- Rutas de la spec. Respuesta de `GET /summaries`: `{enabled: bool, team: Summary|null, attention: [{kind, reason, severity, source:{type,id}, createdAt}], branches: [Summary], agents: [Summary]}`. `Summary` = `{scope, subjectId, headline, bullets, status, generatedAt, model}`. Resúmenes sin `GeneratedAt` y en `stale` se devuelven con `headline` vacío.
- Ruta de rama: `/workspaces/{id}/summaries/branches/*` (resto de la ruta, decodificado).
- `Service.Deps.OnSaved` → `hub.BroadcastFrame(ws, {"type":"summary","scope","subjectId","status","generatedAt"})`.
- `welcome` agrega `"features": {"summaries": bool, "summarySendCode": bool}`.

- [ ] **Paso 1: tests:** `TestGetSummariesShape`, `TestGetSummariesNotMember` (403/404 como el resto de handlers del workspace), `TestGetBranchSummaryWithSlash` **[foco 1]** (`feat/sync`), `TestSummariesDisabledEmpty` (`{enabled:false, team:null, attention:[], branches:[], agents:[]}`), `TestSummaryFrameBroadcast` (stream test: guardar un resumen → frame `summary` al cliente), `TestWelcomeFeatures`.
- [ ] **Paso 2:** FAIL. **Paso 3:** implementar + `shared/api.md` (endpoints, frame, `welcome.features`). **Paso 4:** `go test ./...` en verde.
- [ ] **Paso 5:** commit `feat(api): summaries endpoints and live summary frame`.

### Task 7: Desktop reporta agentes

**Archivos:** crear `desktop/internal/bridge/agentruns.go` (+ test),
`desktop/internal/gitsvc/diffstat.go` (+ test); modificar `desktop/internal/bridge/terminal.go`
(`TerminalOpen`, `TerminalClose`), `desktop/internal/termsvc/termsvc.go` (callback de estado y de
salida con código), `desktop/internal/syncsvc/loop.go` (guardar `welcome.features`).

**Interfaces:**
- Consume: ops de la Tarea 2; `welcome.features.summarySendCode` de la Tarea 6.
- Produce:
  - `gitsvc.Diffstat(ctx, dir string) ([]DiffstatEntry, error)`: `git diff --numstat HEAD` + sin trackear (líneas del archivo como additions), máx 200, binarios con 0/0.
  - `gitsvc.Patch(ctx, dir string, maxBytes int) (string, error)`.
  - `termsvc.Service.OnState func(id string, state string)` y `OnExit func(id string, code int)`.
  - `syncsvc.Workspace.Features() Features{Summaries, SummarySendCode bool}`.
- Reglas: solo terminales abiertas con `cli` de agente (no shells). Run id nuevo por terminal (`newID()` existente). Start con `taskId`, `branch` del worktree. `working→running`, `waiting→paused`, exit 0 `succeeded`, exit ≠0 `failed`, `TerminalClose` con proceso vivo `cancelled`. Diffstat en cada cambio de estado y cada 2 min en `running`; updates solo-diffstat máx cada 10 s. `TerminalResume` también abre un run.

- [ ] **Paso 1: tests:** `TestAgentTerminalEmitsStart`, `TestStateMapsToStatus` (las 5 filas de la tabla de la spec), `TestShellTerminalEmitsNothing`, `TestDiffstatThrottle` (reloj falso), `TestPatchOnlyWhenFeatureOn`, `TestDiffstatNumstatAndUntracked` (repo temporal).
- [ ] **Paso 2:** `cd desktop && go test ./...` → FAIL. **Paso 3:** implementar. **Paso 4:** en verde.
- [ ] **Paso 5:** commit `feat(desktop): report agent terminals as agent runs`.

### Task 8: Desktop entrega resúmenes al frontend

**Archivos:** modificar `desktop/internal/syncsvc/loop.go` (caso `summary` en el switch de
`f.Type`, ~145), `desktop/internal/syncsvc/workspace.go` (evento `teamup:summary`),
`desktop/internal/localstore/sqlite.go` y `store.go` (migración nueva con
`summaries_cache(workspace_id text primary key, body text not null, fetched_at text not null)`),
crear `desktop/internal/bridge/summaries.go` (+ test); `frontend/src/client/bridgeClient.ts`
(+ test).

**Interfaces:**
- `bridge.Summaries(workspaceID string) (json.RawMessage, error)`: GET al servidor; si responde, guarda en cache y devuelve; si falla por red, devuelve lo guardado; sin nada guardado, el error.
- Evento Wails `teamup:summary` con `{workspaceId, scope, subjectId, status, generatedAt}`.
- Frontend: `client.summaries(workspaceId): Promise<SummariesResponse>` y `client.onSummary(cb): () => void`. Tipos `SummariesResponse`, `Summary`, `AttentionItem` en `frontend/src/types.ts`.

- [ ] **Paso 1: tests:** `TestSummaryFrameEmitsEvent`, `TestSummariesCachesAndFallsBack` (servidor caído → body guardado), test de `bridgeClient` para `onSummary`.
- [ ] **Paso 2:** FAIL. **Paso 3:** implementar. **Paso 4:** `go test ./...` y `cd frontend && npm test` en verde.
- [ ] **Paso 5:** commit `feat(desktop): deliver summaries to the frontend with local cache`.

### Task 9: Tarjeta "Team summary" en el Overview

**Archivos:** crear `frontend/src/shared/components/TeamSummary.tsx` (+ `.test.tsx`),
`frontend/src/store/summaries.ts` (+ test); modificar `frontend/src/views/Overview.tsx` (tarjeta
arriba de todo; lo demás sin cambios) y su test.

**Interfaces:**
- Consume: `client.summaries`, `client.onSummary` (Tarea 8); navegación existente de `useUi`.
- Produce: `useSummaries(workspaceId): {data: SummariesResponse | null, loading: boolean}` (pide al montar y en cada `teamup:summary` del workspace).
- Copy exacta: `Team summary`, `Needs attention`, `Branches`, `Agents`, `generated {relative}` (tooltip con hora local exacta), `updating…`, `couldn't update`, `Start an agent or link a task to a branch to see a summary`, `Writing the first summary…`, `Couldn't write the first summary`. Estados de agente: `Working`, `Waiting for you`, `Blocked`, `Done`, `Closed`.
- Enlaces por tipo de fuente según la spec (sección Overview).
- Con `enabled: false` en la respuesta la tarjeta no se renderiza.

- [ ] **Paso 1: tests:** `renders attention before branches and agents`, `shows generated time with exact tooltip`, `stale shows updating…`, `failed keeps last text and shows couldn't update`, `source links navigate` (task, pr, message, branch, agent_run), `refetches on summary event without reload`, `hidden when summaries disabled`, `empty states` **[foco 5]**.
- [ ] **Paso 2:** `npm test -- TeamSummary Overview summaries` → FAIL. **Paso 3:** implementar con componentes y tokens existentes de `shared/components`. **Paso 4:** `npm test` en verde.
- [ ] **Paso 5:** commit `feat(overview): team summary card`.

### Task 10: QA de punta a punta y cierre

- [ ] **Paso 1:** `cd server && TEAMUP_LLM_PROVIDER=fake TEAMUP_SUMMARY_DEBOUNCE=5s go run ./cmd/server`; `desktop/scripts/build-frontend.sh`; `cd desktop && go run ./cmd/teamup`.
- [ ] **Paso 2:** abrir un agente en un worktree con tarea; ver en el log del servidor un solo `Summarize` por ráfaga; Overview cambia sin recargar; "Waiting for you" aparece en "Needs attention" cuando el agente termina el turno. Capturas en claro y oscuro.
- [ ] **Paso 3:** verificar que reiniciar el servidor con resúmenes `stale` los regenera.
- [ ] **Paso 4:** `docs/PENDIENTES.md`: sección "Resúmenes con IA" con lo que quedó afuera (superposición de ramas, comentarios de GitHub, extractos de sesión).
- [ ] **Paso 5:** suites completas (`server`, `desktop`, `frontend`) en verde; commit `docs(pendientes): resúmenes con IA`.

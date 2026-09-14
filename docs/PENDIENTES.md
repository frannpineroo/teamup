# Pendientes

Estado al 2026-09-11. Contexto: un agente de Cursor (Grok) implementó las "fases 0–2" en la
rama `cursor/full-stack-implementation-be09` (PR #2) sin ver las specs reales, que no estaban
subidas. Las specs se subieron a `main` y las fases 1 y 2 de la rama se rehicieron según
`shared/api.md` y `shared/entities.md`.

| Qué | Dónde |
| --- | --- |
| Specs, `AGENTS.md`, seguridad local | `main` @ `01bbf57` |
| Fases 1 y 2 rehechas | rama `cursor/full-stack-implementation-be09` @ `0daee51` (commits `2af05af`, `a3f9e4a`, `0daee51`) |
| CI verde | https://github.com/frannpineroo/teamup/actions/runs/34558212603 |

Antes de seguir, confirmar que nadie empujó encima:

```bash
git fetch origin && git log --oneline 0daee51..origin/cursor/full-stack-implementation-be09
```

---

## 1. Urgente

- [ ] **Frenar al agente de Cursor/Grok** antes de que empiece la fase 3. Si sigue, trabaja
      sobre su propia versión y no sobre las specs.
- [ ] **Actualizar título y descripción del PR #2.** Siguen diciendo "Phase 0, 1 & 2 complete"
      con lo que hizo el agente. La fase 0 no está completa.

## 2. Decisiones para revisar

Tomadas durante la reescritura; la spec no las fija o las cambié.

- [ ] **Cambio en la spec:** `entities.md` ahora incluye `actor_kind` en la tabla `oplog`
      (el `Op` de `api.md` lo tiene y la tabla no).
- [ ] **Integraciones del seed:** solo `github`, `linear` y `slack`, que son los `kind`
      permitidos por la spec. El mock del frontend también tiene `codex` y `claude`.
      Decidir si se amplía la spec o se ajusta el mock.
- [ ] **Plazos:** refresh token 30 días (deslizante), invitación 7 días.
- [ ] **Vinculación de cuentas por email verificado:** si alguien entra con GitHub o Google y el
      email coincide con un usuario existente, se vincula a ese usuario.
- [ ] **`POST /v1/auth/dev-login`:** fuera de la spec. Se mantuvo porque `httpClient.ts` lo usa.
      Solo existe con store en memoria y sin OAuth configurado. Decidir si se documenta en
      `api.md` o se elimina.
- [ ] **Reuso de refresh token tras logout** también revoca la cadena del dispositivo.
- [ ] **Revocación con retraso:** un access token sigue valiendo hasta 15 min después de revocar
      la sesión, y el claim `orgs` puede quedar desactualizado ese tiempo (por diseño del `sid`,
      sin lectura de DB por request).
- [ ] **Creación de workspaces:** no hay endpoint en la spec; hoy solo los crea el seed.

## 3. Limpieza local antes de hacer checkout de la rama

En `/Applications/teamup` (rama `main`) hay trabajo sin commitear que choca con la rama:

- [ ] **`server/` sin trackear:** quedó reemplazado por la versión de la rama (que partió de él).
      Moverlo o borrarlo antes de `git checkout cursor/full-stack-implementation-be09`, o git se
      niega.
- [ ] **31 renames en staging** (`src/` → `frontend/`): la rama ya tiene ese movimiento.
      Descartarlos al pasar a la rama.
- [ ] **Conservar para fases siguientes** (sin trackear, no están en ninguna rama):
  - `desktop/internal/gitsvc` → base para la fase 3. Sin tests.
  - `frontend/src/client/` (`mockClient`, `httpClient`, `bridgeClient`, `types.ts`) y
    `frontend/src/domain/` → base para la fase 0. **No compila:** tres archivos importan
    `../data/workspace`, que ya no existe (`Overlays.tsx`, `store/workspace.tsx`, `views/Chat.tsx`).
- [ ] **Hook pre-commit:** la versión de `main` bloquea cualquier valor de `.env` de 8+ caracteres,
      incluidas URLs públicas. La de la rama solo compara valores con forma de secreto. Se
      resuelve al mergear el PR.

## 4. Fase 0: normalización del frontend (incompleta)

- [ ] Reemplazar `frontend/src/lib/client.ts` (interfaz inventada por el agente) por el puerto
      `WorkspaceClient` de `api.md` (`session`, `signIn`, `signOut`, `snapshot`, `mutate`,
      `subscribe`, `publishPresence`, `git`). Partir de `frontend/src/client/` local.
- [ ] Normalizar el store del frontend (`store/workspace.tsx`): el agente no lo tocó.
- [ ] Tipos en `frontend/src/domain/types.ts` alineados con `entities.md`.
- [ ] Arreglar los imports rotos de `../data/workspace` y agregar tests.

## 5. Fase 3: desktop local-first

- [ ] Wails como contenedor del frontend (`BridgeClient`).
- [ ] Esquema SQLite local espejo de `entities.md`, más `device_workspaces` (solo local).
- [ ] Outbox, `last_seq` por workspace y `SyncService` con reintentos y backoff.
- [ ] `GitService` (partir de `desktop/internal/gitsvc` local) con tests.
- [ ] Refresh token en el llavero del sistema operativo.

## 6. Fase 4: sync en tiempo real

El store ya soporta `Snapshot`, `ListOps`, `HeadSeq` y `Apply` transaccional; faltan la capa de
ops y los endpoints.

- [ ] Paquete `internal/ops`: validación, autorización (membresía, pertenencia al workspace,
      visibilidad de hilos) y derivación de `events` para todo el vocabulario de `api.md`.
- [ ] `GET /v1/workspaces/{id}/snapshot`, `GET .../ops?since=&limit=`, `POST .../mutations`
      (idempotencia por `id`).
- [ ] WebSocket `GET /v1/workspaces/{id}/stream`: `hello`/`welcome`, `ops`, `ack`, presencia
      (heartbeat 5 s, expira a 15 s), `typing`, ping/pong, límites de 100 ops/s y 20 frames de
      presencia/s.
- [ ] `WriteTimeout` de 30 s en `cmd/server` corta conexiones largas: resolverlo para el stream.
- [ ] `OldestSeq` devuelve 0 porque el oplog no se recorta; definir retención y `resync`.

## 7. Fases 5 y 6

- [ ] Colaboración: mensajes en vivo, typing, no leídos (`thread_reads`), menciones.
- [ ] Agentes: `agent_runs` (tabla ya creada), `agent.run.start` / `agent.run.update`, worktree
      por ejecución.

## 8. Endurecimiento y operación

- [ ] **OAuth real sin probar de punta a punta:** los tests usan un proveedor falso. Registrar
      apps de GitHub y Google con callbacks `<TEAMUP_PUBLIC_URL>/v1/auth/{github,google}/callback`
      y probar el flujo completo.
- [ ] **Rate limiting** en endpoints de auth (el código `rate_limited` existe en la spec, sin uso).
- [ ] **Limpieza periódica** de `login_sessions` y `device_sessions` expiradas.
- [ ] **Invitaciones:** hoy devuelven el token; falta envío por email.

---

## Referencia rápida

```bash
# Postgres local (127.0.0.1:5433; ver AGENTS.md)
docker compose up -d --wait

# Server con Postgres (en la rama)
set -a; source .env; set +a
cd server
go run ./cmd/server          # migra al arrancar
go run ./cmd/seed            # datos de demo, idempotente
go run ./cmd/migrate status

# Server sin base (memoria + dev-login)
cd server && env -u TEAMUP_DB_URL -u TEAMUP_JWT_SECRET -u TEAMUP_ENCRYPTION_KEY go run ./cmd/server

# Tests (TEAMUP_TEST_DB_URL en .env incluye los de Postgres)
cd server && go test -race ./...
```

`.env` local (gitignored) ya tiene `POSTGRES_PASSWORD`, `TEAMUP_DB_URL`, `TEAMUP_JWT_SECRET`,
`TEAMUP_ENCRYPTION_KEY` y `TEAMUP_TEST_DB_URL`.

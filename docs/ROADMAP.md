# Roadmap

Mapa de alto nivel de las fases del proyecto: qué hay, en qué orden conviene implementarlas y
qué depende de qué. El detalle táctico de corto plazo (decisiones sueltas, comandos, limpieza)
vive en `docs/PENDIENTES.md`. Las specs normativas son `shared/api.md` y `shared/entities.md`;
este documento no las reemplaza, solo secuencia el trabajo sobre ellas.

## Cómo se organiza el trabajo de acá en adelante

- **Una fase, una rama.** A partir de la fase 0 (inclusive) cada fase se implementa en su
  propia rama, creada desde `main` (una vez mergeadas las fases 1 y 2 del PR #2). Nada de
  seguir amontonando fases nuevas en `cursor/full-stack-implementation-be09`.
- **Una fase, un doc.** Antes de escribir código de una fase se crea
  `docs/phases/fase-N-slug.md` a partir de `docs/phases/TEMPLATE.md`, con tareas concretas,
  alcance (qué queda afuera) y criterios de aceptación. Ese doc es el que se itera mientras se
  implementa; este `ROADMAP.md` solo se actualiza cuando cambia el estado o el orden de una
  fase.
- **Al mergear una fase**, actualizar la tabla de estado de este archivo y dejar el doc de la
  fase como referencia histórica (no hace falta borrarlo).

## Estado actual (2026-09-14)

| Fase | Qué es | Estado | Dónde |
| --- | --- | --- | --- |
| 1 | Dominio y store (Postgres + memoria) | ✅ Hecha | `cursor/full-stack-implementation-be09` |
| 2 | Auth OAuth/PKCE + tenancy (orgs, agentes) | ✅ Hecha | `cursor/full-stack-implementation-be09` |
| 0 | Cliente de frontend (`WorkspaceClient` real) | 🟡 En progreso | `cursor/full-stack-implementation-be09` (base traída, falta enchufar) |
| 4 | Sync en tiempo real (ops, endpoints, WebSocket) | ⬜ No empezada | — |
| 3 | Desktop local-first (Wails, SQLite, outbox) | ⬜ No empezada (solo `desktop/internal/gitsvc` suelto, sin tests) | — |
| 5 | Colaboración en vivo (typing, no leídos, menciones) | ⬜ No empezada | — |
| 6 | Agentes (`agent_runs`, eventos, worktrees) | ⬜ No empezada | — |
| — | Endurecimiento (OAuth real e2e, rate limit, limpieza de sesiones, invitaciones por email) | ⬜ No empezada | — |

## Grafo de dependencias

```mermaid
graph TD
  F1["Fase 1: Dominio y store"] --> F2["Fase 2: Auth y tenancy"]
  F1 --> F4["Fase 4: Sync en tiempo real"]
  F2 --> F4
  F2 --> H["Endurecimiento"]
  F0["Fase 0: Cliente frontend"] --> F3["Fase 3: Desktop local-first"]
  F4 --> F3
  F4 --> F5["Fase 5: Colaboración en vivo"]
  F0 --> F5
  F4 --> F6["Fase 6: Agentes"]
  F3 --> F6
```

## Orden recomendado y por qué

La numeración original (0→6) es la de la spec conceptual, pero **no es el orden de
implementación**: fase 3 depende de fase 4, así que conviene adelantar esta última. Orden
sugerido:

1. **Fase 0 — Cliente frontend.** Ya en curso. No depende de nada que falte: el
   `MockClient` alcanza para terminarla sin tocar el server. La única parte que sí depende de
   otra fase es `HttpClient` contra un server real, y esa dependencia (fase 2, auth) ya está
   resuelta.
2. **Fase 4 — Sync en tiempo real.** Es puro backend y ya puede arrancar (depende de 1 y 2,
   ambas hechas). Adelantarla porque **fase 3 no puede cerrarse sin ella**: el `SyncService`
   del desktop necesita `GET snapshot`, `GET ops`, `POST mutations` y el WebSocket de stream
   para tener contra qué hablar.
3. **Fase 3 — Desktop local-first.** Depende de fase 0 (el contrato `WorkspaceClient` /
   `BridgeClient` tiene que estar estable antes de implementar el lado Go) y de fase 4 (los
   endpoints de sync). El `GitService` (`desktop/internal/gitsvc`) es la excepción: no depende
   de ninguna de las dos y se puede endurecer con tests en paralelo, en cualquier momento.
4. **Fase 5 — Colaboración en vivo.** Depende de fase 4 (ops + WebSocket para mensajes/typing
   en vivo) y de fase 0 (el store del frontend ya tiene que consumir el puerto real, no el
   mock viejo).
5. **Fase 6 — Agentes.** Depende de fase 4 (eventos `agent.run.*` viajan por el mismo
   oplog/WebSocket) y de fase 3 (worktree por ejecución es un concepto del desktop local).
6. **Endurecimiento.** Solo depende de fase 2 (ya hecha), así que se puede intercalar en
   cualquier momento — pero conviene cerrarla antes de exponer el server fuera de desarrollo
   (OAuth real de punta a punta, rate limiting, limpieza de sesiones).

Resumen visual del orden:

```
Fase 1 ✅ → Fase 2 ✅ → Fase 4 → Fase 3 → Fase 6
                      ↘ Fase 5 ↗
Fase 0 (en paralelo, ya en curso) → alimenta a Fase 3 y Fase 5
Endurecimiento: en paralelo a partir de Fase 2, antes de producción
```

## Fases en detalle

Resumen corto; el detalle de implementación (tareas, criterios de aceptación) vive en
`docs/phases/fase-N-slug.md` una vez que la fase arranca.

### Fase 0 — Cliente frontend
Reemplazar `frontend/src/lib/client.ts` (interfaz inventada) por el puerto `WorkspaceClient`
real de `shared/api.md`. Ya existen `frontend/src/client/` (mock, http, bridge) y
`frontend/src/domain/` alineados con `shared/entities.md`; falta enchufarlos al store
(`frontend/src/store/workspace.tsx`) y a las vistas, y borrar `frontend/src/data/workspace.ts`
y `frontend/src/lib/client.ts` una vez que nada los importe.

### Fase 4 — Sync en tiempo real
Paquete `internal/ops` (validación, autorización, derivación de eventos para todo el
vocabulario de `api.md`); endpoints `GET /v1/workspaces/{id}/snapshot`,
`GET .../ops?since=&limit=`, `POST .../mutations` (idempotentes por `id`); WebSocket
`GET .../stream` (hello/welcome, ops, ack, presencia, typing, ping/pong, rate limits);
resolver el `WriteTimeout` de 30s de `cmd/server` para conexiones largas; definir retención y
`resync` del oplog (`OldestSeq` hoy siempre da 0).

### Fase 3 — Desktop local-first
Wails como contenedor del frontend (`BridgeClient`); esquema SQLite espejo de
`entities.md` + `device_workspaces` (solo local); outbox y `last_seq` por workspace;
`SyncService` con reintentos/backoff contra los endpoints de fase 4; `GitService` con tests
(base en `desktop/internal/gitsvc`); refresh token en el llavero del SO.

### Fase 5 — Colaboración en vivo
Mensajes en vivo, indicador de "escribiendo", no leídos (`thread_reads`), menciones — todo
sobre la infraestructura de ops/WebSocket de fase 4.

### Fase 6 — Agentes
Tabla `agent_runs` (ya creada), eventos `agent.run.start` / `agent.run.update`, worktree por
ejecución (depende del `GitService`/SQLite de fase 3).

### Endurecimiento
OAuth real de punta a punta (hoy los tests usan un proveedor falso — registrar apps de GitHub
y Google), rate limiting en endpoints de auth (`rate_limited` existe en la spec, sin uso),
limpieza periódica de `login_sessions`/`device_sessions` expiradas, envío de invitaciones por
email (hoy solo devuelven el token).

## Convención de ramas y docs por fase

- Rama: `fase-N-slug` (ej. `fase-4-sync`, `fase-3-desktop`), creada desde `main`.
- Doc: `docs/phases/fase-N-slug.md`, copiado de `docs/phases/TEMPLATE.md` al arrancar la fase.
- PR de la fase: título `feat(fase N): <resumen>`, descripción enlaza al doc de la fase.
- Al mergear: actualizar la tabla de "Estado actual" de este archivo.

## Referencia

- Specs normativas: `shared/api.md`, `shared/entities.md`.
- Estado táctico, decisiones abiertas y comandos de arranque: `docs/PENDIENTES.md`.

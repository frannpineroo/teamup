# Roadmap

Mapa de alto nivel de las fases del proyecto: qué hay, en qué orden conviene implementarlas y
qué depende de qué. El detalle táctico de corto plazo (decisiones sueltas, comandos, limpieza)
vive en `docs/PENDIENTES.md`. Las specs normativas son `shared/api.md` y `shared/entities.md`;
este documento no las reemplaza, solo secuencia el trabajo sobre ellas.

## Cómo se organiza el trabajo de acá en adelante

- **Una fase, una rama.** A partir de la fase 0 (inclusive) cada fase se implementa en su
  propia rama, creada desde `main` (una vez mergeadas las fases 1 y 2 del PR #2). Nada de
  seguir amontonando fases nuevas en `cursor/full-stack-implementation-be09`.
- **Un feature, un spec.** Antes de escribir código se crea `docs/specs/<slug>.md` (alcance,
  decisiones, aceptación). El protocolo sigue en `shared/api.md` / `shared/entities.md`; el
  spec de feature no los reemplaza. El plan de cortes SDD vive en `docs/plans/`.
  `docs/phases/` es histórico (fases 0 y 7).
- **Al mergear**, actualizar la tabla de estado de este archivo.

## Estado actual (2026-10-25)

| Fase | Qué es | Estado | Dónde |
| --- | --- | --- | --- |
| 1 | Dominio y store (Postgres + memoria) | ✅ Hecha | `cursor/full-stack-implementation-be09` |
| 2 | Auth OAuth/PKCE + tenancy (orgs, agentes) | ✅ Hecha | `cursor/full-stack-implementation-be09` |
| 0 | Cliente de frontend (`WorkspaceClient` real) | ✅ Hecha; el mock se eliminó en fase 8 | `cursor/full-stack-implementation-be09`, ver `docs/phases/fase-0-frontend-cliente.md` |
| 7 | Mejoras de frontend (UX, rendimiento, escalabilidad) | ✅ Hecha (P0, P1 y P2) | `fase-7-p1-p2`, ver `docs/phases/fase-7-frontend-improvements.md` |
| 4 | Sync en tiempo real (ops, endpoints, WebSocket) | ✅ Hecha | `fase-4-sync`, ver [`docs/specs/realtime-sync.md`](specs/realtime-sync.md) |
| 3 | Desktop local-first (Wails, SQLite, outbox, Git) | ✅ Hecha (3a y 3b) | `docs/specs/desktop-local-first.md`, `docs/superpowers/specs/2026-09-23-desktop-git-design.md` |
| 8 | Componentes de punta a punta (Tasks, Team con chat entre compañeros, Overview, Activity) | ✅ Hecha | `fase-8-componentes`, ver `docs/superpowers/specs/2026-09-23-componentes-e2e-design.md` |
| 5 | Colaboración en vivo (General, grupos, no leídos, menciones, typing) | ✅ Hecha | `fase-5-colaboracion`, ver `docs/superpowers/specs/2026-09-28-colaboracion-en-vivo-design.md` |
| 6a | Terminal embebida y CLIs de agentes | ✅ Hecha | `fase-6-agentes`, ver `docs/superpowers/specs/2026-09-29-terminal-agentes-design.md` |
| 6b | Acciones de git desde teamup (cambiar de rama, pull, commit, push) | ✅ Hecha | `fase-6b-git`, ver `docs/superpowers/specs/2026-09-29-git-desde-teamup-design.md` |
| 6c | Presencia "trabajando en #N con <CLI>" y push en Activity | ✅ Hecha | `fase-6c-presencia`, ver `docs/superpowers/specs/2026-10-01-presencia-de-trabajo-design.md` |
| R1 | Rediseño de vistas: paleta negra y monospace, riel + panel izquierdo, terminal como vista Desk, Settings de la app | ✅ Hecha | `rediseno-vistas`, ver `docs/superpowers/specs/2026-10-01-rediseno-r1-design.md` |
| Shell único | Sin barra superior, un solo sidebar por vista, panel derecho Files/Git (adelanta R3), notificaciones en lugar de Activity, ⌘K con tres comandos, componentes en `shared/components` | ✅ Hecha | `shell-unico`, ver `docs/superpowers/specs/2026-10-11-shell-unico-design.md` |
| R2, R4 | Rediseño de Tasks (árbol y board) y del resto de las vistas | ✅ Hecha | ver `docs/PENDIENTES.md` |
| R5 | Rediseño macOS (incluye correcciones R5b: CSS único, paneles redimensionables y Tasks como tablero) | ✅ Hecha | `r5-rediseno-macos`, ver `docs/superpowers/specs/2026-10-20-r5-rediseno-macos-design.md` |
| Login | Login con email y GitHub | ✅ Hecha (2026-10-25) | `login-email-github`, ver `docs/superpowers/specs/2026-10-25-login-email-github-design.md` |
| — | Endurecimiento (OAuth real e2e, rate limit, limpieza de sesiones, invitaciones por email) | ⬜ No empezada | — |
| 9 | Vista en vivo del modelo de datos | ✅ Hecha | ver "Fases planeadas" |
| 10 | Configuración de la app (workspaces, invitaciones, grupos) | ✅ Hecha | ver "Fases planeadas" |
| 11 | Contexto de tarea para el agente ("Trabajar en esto") | ✅ Hecha | `fase-11-contexto-agente`, ver `docs/superpowers/specs/2026-10-01-contexto-de-tarea-design.md` |
| 12 | Revisión de código dentro de teamup | ✅ Hecha | `fase-12-revision`, ver `docs/superpowers/specs/2026-10-12-fase-12-revision-design.md` |
| 13 | Notificaciones: agente esperando y tarea asignada (menciones, reviews y bandeja quedan en `PENDIENTES.md`) | ✅ Hecha | `fase-13-notificaciones`, ver `docs/superpowers/specs/2026-10-30-fase-13-notificaciones-design.md` |
| W | Worktrees: uno por tarea, Work on this reclama la tarea, Team worktrees en Overview | ✅ Hecha | `worktrees`, ver `docs/superpowers/specs/2026-10-31-worktrees-design.md` |
| T | Terminales y pestañas: vista por worktree, barra estilo Orca, paneles divididos, atajos y buscador ⌘P | ✅ Hecha | `terminales-pestanas`, ver `docs/superpowers/specs/2026-11-06-terminales-y-pestanas-design.md` |
| 14 | Búsqueda global | 📝 Planeada | ver "Fases planeadas" |

R5 y R5b: cerradas y fusionadas en `main`; suite completa en verde (server, desktop y
frontend). Plan: `docs/superpowers/plans/2026-10-20-r5b-correcciones.md`.

## Grafo de dependencias

```mermaid
graph TD
  F1["Fase 1: Dominio y store"] --> F2["Fase 2: Auth y tenancy"]
  F1 --> F4["Fase 4: Sync en tiempo real"]
  F2 --> F4
  F2 --> H["Endurecimiento"]
  F0["Fase 0: Cliente frontend"] --> F3["Fase 3: Desktop local-first"]
  F0 --> F7["Fase 7: Mejoras de frontend"]
  F4 --> F3
  F4 --> F5["Fase 5: Colaboración en vivo"]
  F0 --> F5
  F4 --> F6["Fase 6: Agentes"]
  F3 --> F6
  F7 -.-> F3
  F7 -.-> F5
  F4 --> F9["Fase 9: Vista del modelo de datos"]
  F2 --> F10["Fase 10: Configuración"]
  F6 --> F11["Fase 11: Contexto de tarea"]
  F3 --> F12["Fase 12: Revisión de código"]
  F5 --> F13["Fase 13: Notificaciones"]
  F4 --> F14["Fase 14: Búsqueda global"]
```

Las flechas punteadas (`F7 -.-> F3`, `F7 -.-> F5`) no son un bloqueo real, son una
recomendación de orden: conviene resolver los ítems P0 de fase 7 antes de sumar el tráfico de
presencia/typing de fase 5 y los estados offline de fase 3.

## Orden recomendado y por qué

La numeración original (0→6) es la de la spec conceptual, pero **no es el orden de
implementación**: fase 3 depende de fase 4, así que conviene adelantar esta última. Fase 7
(`docs/frontend-improvements.md`) no es parte de esa spec original — es una iniciativa nueva,
solo de frontend, que no cambia `shared/api.md` ni `shared/entities.md` y por eso solo depende
de fase 0. Orden sugerido:

1. **Fase 0 — Cliente frontend.** ✅ Hecha (`docs/phases/fase-0-frontend-cliente.md`). El store
   habla con `WorkspaceClient` en vez de simular datos localmente; desde fase 8 no queda
   ningún cliente falso fuera de los tests.
2. **Fase 7 — Mejoras de frontend, ítems P0 primero.** Solo depende de fase 0 (ya hecha) y es
   pura UI: no toca protocolo de sync ni modelo de entidades, así que puede arrancar ya, en
   paralelo con fase 4. Conviene resolver antes que nada los dos ítems P0 del doc — estados de
   carga/error/conexión y aislar las actualizaciones del store (`WorkspaceProvider`) — porque
   fase 5 (mensajes y typing en vivo) y fase 3 (desktop offline-first) van a multiplicar
   exactamente los problemas que esos dos ítems corrigen: más renders en cascada por cada
   evento de presencia, y más ambigüedad de estado cuando la app queda sin conexión. El resto
   del doc (P1 layout/selectores, P2 virtualización/accesibilidad) puede avanzar en paralelo al
   resto de fases, como el Endurecimiento.
3. **Fase 4 — Sync en tiempo real.** Es puro backend y ya puede arrancar (depende de 1 y 2,
   ambas hechas). Adelantarla porque **fase 3 no puede cerrarse sin ella**: el `SyncService`
   del desktop necesita `GET snapshot`, `GET ops`, `POST mutations` y el WebSocket de stream
   para tener contra qué hablar.
4. **Fase 3 — Desktop local-first.** Depende de fase 0 (el contrato `WorkspaceClient` /
   `BridgeClient` tiene que estar estable antes de implementar el lado Go) y de fase 4 (los
   endpoints de sync). El `GitService` (`desktop/internal/gitsvc`) es la excepción: no depende
   de ninguna de las dos y se puede endurecer con tests en paralelo, en cualquier momento.
5. **Fase 5 — Colaboración en vivo.** Depende de fase 4 (ops + WebSocket para mensajes/typing
   en vivo) y de fase 0 (el store del frontend ya tiene que consumir el puerto real, no el
   mock viejo). Idealmente arranca después de los ítems P0 de fase 7.
6. **Fase 6 — Agentes.** Depende de fase 4 (eventos `agent.run.*` viajan por el mismo
   oplog/WebSocket) y de fase 3 (worktree por ejecución es un concepto del desktop local).
7. **Endurecimiento y resto de fase 7 (P1/P2).** Solo dependen de fase 2 y fase 0
   respectivamente (ya hechas), así que se pueden intercalar en cualquier momento — pero
   conviene cerrarlos antes de exponer el producto fuera de desarrollo (OAuth real de punta a
   punta, rate limiting, limpieza de sesiones; layout adaptable, virtualización, accesibilidad).

Resumen visual del orden:

```
Fase 1 ✅ → Fase 2 ✅ → Fase 4 → Fase 3 → Fase 6
                      ↘ Fase 5 ↗
Fase 0 ✅ (ya alimenta a Fase 3 y Fase 5)
Fase 7 P0 (carga/error/conexión, aislar store): apenas fase 0, antes de Fase 5
Fase 7 P1/P2 y Endurecimiento: en paralelo desde Fase 0/2, antes de producción
```

## Fases en detalle

Resumen corto; el detalle de implementación (tareas, criterios de aceptación) vive en
`docs/specs/<slug>.md` al arrancar el feature.

### Fase 0 — Cliente frontend
✅ Hecha. Detalle, decisiones y límites conocidos en
[`docs/phases/fase-0-frontend-cliente.md`](phases/fase-0-frontend-cliente.md). En resumen: el
store (`frontend/src/store/workspace.tsx`) ya no simula datos localmente — habla con
`WorkspaceClient` (`session`/`snapshot`/`mutate`/`subscribe`/`publishPresence`/`git`) a través de un nuevo `frontend/src/store/selectors.ts` que proyecta `Entities` a
los view models que las vistas ya consumían. Se borraron `frontend/src/data/workspace.ts` y
`frontend/src/lib/client.ts` (la interfaz inventada, sin uso real).

### Fase 7 — Mejoras de frontend (UX, rendimiento, escalabilidad)
✅ Hecha (cortes 7.1–7.16). Desglose de cortes en
[`docs/phases/fase-7-frontend-improvements.md`](phases/fase-7-frontend-improvements.md).
Producto y criterios en [`docs/frontend-improvements.md`](frontend-improvements.md). No cambia
`shared/api.md` ni `shared/entities.md` — es trabajo sobre el frontend existente
(`frontend/src/store/workspace.tsx`, vistas, overlays), independiente del backend. Prioridad
propuesta en el doc:

- **P0:** estados explícitos de `loading`/`ready`/`offline`/`error` (bootstrap y Git); aislar
  el estado de dominio/sync del estado efímero de UI para que un draft de chat no re-renderice
  toda la app.
- **P1:** índices y selectores memoizados (`membersById`, `tasksById`, `prsByTaskId`, ...);
  layout adaptable bajo 1080px y mejor jerarquía visual de estados.
- **P2:** virtualización de árbol de repositorio, código, feed y chat; accesibilidad de
  controles iconográficos y overlays (foco, `Escape`, ARIA).

Rama `fase-7-frontend-improvements`. Se implementa por cortes (7.1–7.16); P0 primero.

### Fase 4 — Sync en tiempo real
Spec: [`docs/specs/realtime-sync.md`](specs/realtime-sync.md). Backend only: `internal/ops`,
snapshot / ops / mutations, hub WebSocket (presencia y typing como transporte), sin recorte
de oplog. El frontend y el apply optimista quedan afuera.

### Fase 3 — Desktop local-first
Wails como contenedor del frontend (`BridgeClient`); esquema SQLite espejo de
`entities.md` + `device_workspaces` (solo local); outbox y `last_seq` por workspace;
`SyncService` con reintentos/backoff contra los endpoints de fase 4; `GitService` con tests
(base en `desktop/internal/gitsvc`); refresh token en el llavero del SO.

### Fase 5 — Colaboración en vivo
Mensajes en vivo, indicador de "escribiendo", no leídos (`thread_reads`), menciones — todo
sobre la infraestructura de ops/WebSocket de fase 4.

✅ Hecha. Team suma Canales: General (un hilo `project` por workspace, que crea el server) y
grupos privados libres con dueño. No leídos por conversación y en la sidebar, menciones `@`
dentro del texto del mensaje, indicador de escritura y auto-scroll. Quedó afuera:
notificaciones del sistema, `@todos`, grupos abiertos al equipo, transferir o borrar grupos.

### Fase 6 — Agentes
teamup no corre agentes: cada persona usa la CLI de su agente (Claude Code, Codex, Cursor
Agent, Gemini CLI, opencode) en una terminal embebida y se loguea con esa CLI. Se divide en
tres:

- **6a — Terminal embebida.** ✅ Hecha. Panel inferior con pestañas, menú de CLIs detectadas
  por el shell de login, comando de instalación precargado sin ejecutar, aviso al cerrar
  con terminales activas. Solo macOS y Linux.
- **6b — Acciones de git.** ✅ Hecha. En Project: selector de ramas (locales y de origin,
  crear rama), `↑N ↓N`, Pull solo avance rápido, Push/Publish y panel de cambios con commit
  por archivos. Todo con el `git` del sistema; conflictos y rebase van a la terminal.
- **6c — Presencia de trabajo.** ✅ Hecha. **Work on this** en la tarea abre una pestaña de
  terminal ligada a ella y la presencia dice "Working on #12 with Claude Code" en Team, el
  Overview y la tarea, mientras la pestaña viva. Cada push hecho desde la clone (botón,
  terminal embebida o externa) se lee del reflog y aparece una vez en Activity y el
  Overview, ligado a la tarea de la rama. Sin el modelo: las CLIs no lo exponen.

`agent_runs` y el worktree por ejecución salieron del alcance: nada de lo anterior los
necesita.

### Endurecimiento
OAuth real de punta a punta (hoy los tests usan un proveedor falso — registrar apps de GitHub
y Google), rate limiting en endpoints de auth (`rate_limited` existe en la spec, sin uso),
limpieza periódica de `login_sessions`/`device_sessions` expiradas, envío de invitaciones por
email (hoy solo devuelven el token).

## Fases planeadas (después de 6b y 6c)

Ideas acordadas el 2026-09-29; cada una lleva su spec en `docs/superpowers/specs/` antes de
empezar. La numeración no es el orden. Orden sugerido: 6b → 6c → 11 → 10 → 9 → 12 → 13 → 14.
La 11 va primero porque junta todo lo de la fase 6 mientras está fresco.

### Fase 9 — Vista en vivo del modelo de datos
Una vista nueva que muestra las entidades y cómo se crean y editan en tiempo real, para que el
equipo vea crecer el modelo. Se eligió el esquema de la base de datos del proyecto clonado,
leído de los archivos del repo (no el modelo de teamup ni una conexión a una DB).
✅ Hecha. DER del esquema del proyecto leído de las migraciones SQL y `schema.prisma` del
repo, con lo nuevo o cambiado respecto de `HEAD` resaltado y actualizado cada 3 s mientras
la vista está abierta.

### Fase 10 — Configuración
Pantalla de configuración de la app. Absorbe pendientes de `docs/PENDIENTES.md`: crear
workspaces desde la app (hoy solo el seed), invitar gente y que al aceptar entre al
workspace, y administrar grupos (transferir dueño, borrar).
✅ Hecha (10a). Inicio de proyectos estilo VS Code, crear y cambiar proyectos desde la app,
invitaciones por proyecto (al aceptar entrás al proyecto) y Configuración (proyecto, carpeta,
miembros, invitaciones). La org quedó oculta: cada persona tiene una org personal. Pasa a la
10b: roles y bajas de miembros, transferir y borrar grupos, borrar proyectos.
✅ Hecha (10b). Roles y bajas de miembros, salir y borrar proyectos, transferir y borrar
grupos; nadie puede ascenderse a owner de un grupo; la lista de miembros y agentes de la org
es solo para sus admins; quien pierde el acceso con la app abierta vuelve a Inicio.

### Fase 11 — Contexto de tarea para el agente
Desde una tarea, "Trabajar en esto": crea la rama (6b), abre la terminal con la CLI elegida
(6a) pasándole la descripción, el checklist y el hilo de la tarea, y marca la presencia (6c).
✅ Hecha. Work on this cambia a la rama de la tarea (o crea `task-N-<slug>` y la guarda en la
tarea) y arranca la CLI con un prompt con título, descripción, checklist y los últimos 20
mensajes del hilo.

### Fase 12 — Revisión de código
Ver el diff de una PR o rama, comentar por línea y aprobar o pedir cambios, sobre
`pull_requests` y las review decisions de `shared/entities.md`. Los comentarios quedan en el
hilo de la tarea para que el agente los pueda leer.
✅ Hecha. PRs propias de teamup ligadas a tareas (una abierta por tarea), con el diff contra la
base calculado en el clone tras un fetch. Los comentarios por línea van al hilo de la tarea,
que ahora se crea con el primer mensaje y se ve en la tarea. Approve y Request changes (con
nota) quedan fijados al commit. La vista Reviews muestra *Needs your review*. El merge se
detecta solo con merge commit o fast-forward; squash y rebase se marcan con Mark merged. Work
on this suma un bloque Review al prompt. La fase trajo además el componente `Button` único y
el panel Git estilo Orca.

### Fase 14 — Búsqueda global
Un buscador único para tareas, mensajes, archivos del repo y commits, desde la paleta de
comandos.

## Convención de ramas y docs por fase

- Rama: `fase-N-slug` (ej. `fase-4-sync`, `fase-3-desktop`), creada desde `main`.
- Spec: `docs/specs/<slug>.md`. Plan de cortes: `docs/plans/`.
- PR: título `feat(fase N): <resumen>`, descripción enlaza al spec.
- Al mergear: actualizar la tabla de "Estado actual" de este archivo.

## Referencia

- Specs normativas: `shared/api.md`, `shared/entities.md`.
- Estado táctico, decisiones abiertas y comandos de arranque: `docs/PENDIENTES.md`.

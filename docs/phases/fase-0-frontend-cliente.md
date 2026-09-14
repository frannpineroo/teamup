# Fase 0 — Cliente de frontend

> Implementada en `cursor/full-stack-implementation-be09` (no en una rama propia: arrancó
> antes de que existiera la convención de "una fase, una rama" de `docs/ROADMAP.md`).

## Objetivo

Que la UI deje de leer/escribir un fixture local mutado a mano (`data/workspace.ts` +
`store/workspace.tsx`) y pase a hablar exclusivamente con el puerto `WorkspaceClient` de
`shared/api.md`: snapshot normalizado, mutaciones como ops, suscripción para lo que llega en
vivo. Con esto terminado, cambiar `MockClient` por `HttpClient` (fase 4) o por `BridgeClient`
(fase 3) no debería tocar ni un view.

## Depende de

- Nada que faltara: `MockClient` implementa el puerto completo sin servidor real.

## Bloquea a

- Fase 3: `BridgeClient` implementa el mismo puerto; el desktop no puede empezar si el
  contrato que consume el store todavía se mueve.
- Fase 5: la UI de colaboración en vivo se agrega sobre este store, no sobre el reducer viejo.

## Alcance

**Adentro:**
- `frontend/src/store/selectors.ts`: proyecta `Entities` (+ `Presence`, + un par de overrides
  locales) a los view models de `src/types.ts` (`Workspace`, `Member`, `Task`, `ChatSession`,
  `ProjectFile`). Es la pieza nueva: existía la nota de que debía existir, pero no el archivo.
- `frontend/src/store/workspace.tsx`: reescrito por completo. Ya no simula nada localmente;
  hace `client.session()` → `signIn()` → `snapshot()` → `subscribe()`, aplica ops con
  `domain/apply.ts`, y publica presencia propia con `client.publishPresence`. El árbol de
  archivos y el contenido/diff de cada archivo salen de `client.git` (`GitPort`), cacheados
  bajo demanda al abrir un archivo.
- `frontend/src/client/index.ts`: fábrica que elige `BridgeClient` / `HttpClient` / `MockClient`
  según el entorno (bridge de Wails presente, `VITE_API_URL` seteada, o ninguna).
- `frontend/src/lib/files.ts`: `walkFiles` suelto de `data/workspace.ts` (era una utilidad
  genérica sobre `FileNode`, no parte del fixture).
- Se borraron `frontend/src/data/workspace.ts` y `frontend/src/lib/client.ts` (+ su test): el
  primero era el fixture viejo ya migrado a `client/mock/fixtures/seedData.ts`; el segundo era
  la interfaz "inventada" que este trabajo reemplaza y que ningún código llegó a usar.
- Tests: `frontend/src/store/selectors.test.ts` (unitarios, sin cliente) y
  `frontend/src/store/workspace.test.tsx` (integración contra `MockClient` real, vía
  `@testing-library/react`).
- Se arreglaron cuatro errores preexistentes que impedían compilar con `tsc -b`
  (`erasableSyntaxOnly` no permite parameter properties en `httpClient.ts` y `client/types.ts`;
  dos imports/parámetros sin usar).

**Afuera (explícitamente, para no scope-creep):**
- No hay pantalla de login: el store llama `signIn('github')` automáticamente si `session()`
  da `null`. `MockClient` ignora el proveedor y firma como el usuario de fixture. OAuth real
  es "Endurecimiento" en el `ROADMAP.md`, no esta fase.
- No se tocó ninguna vista ni componente más allá de dos líneas de import (`walkFiles` pasó de
  `../data/workspace` a `../lib/files`). El objetivo era cambiar de dónde sale el dato sin
  reescribir 2500 líneas de `views/`+`components/` que ya estaban bien escritas contra
  `src/types.ts`.
- No se implementó typing en vivo: `onTyping` está cableado (el store lo pasa a `subscribe`)
  pero no hay UI que lo consuma todavía. Es fase 5.

## Specs relevantes

`shared/api.md` § `WorkspaceClient`, § vocabulario de ops, § `GitPort`. `shared/entities.md`
para la forma de `Entities` (ya existía en `domain/types.ts` antes de esta fase).

## Decisiones tomadas / a revisar

- **`agent-state` (pausar/reanudar/detener un agente desde `Team`) es local y no sincronizado.**
  El vocabulario de ops de `api.md` no tiene nada para pisar la presencia de otro actor; lo que
  hay es `agent.run.update`, explícitamente reservado para fase 6 (`apply.ts` ya lo decía antes
  de esta fase: *"Agent-run ops are accepted by the schema but have no UI surface until phase
  6"*). Mientras tanto esto guarda un override efímero en el store (`presenceOverrides`) que se
  pisa solo en cuanto llega una `Presence` real de ese actor. Se pierde al refrescar, a
  propósito: no es dato, es cosmético.
- **`close-chat-tab` esconde el hilo localmente, no lo borra.** El vocabulario de ops no tiene
  `thread.delete`. El thread sigue existiendo para el resto de participantes; este dispositivo
  lo filtra de su lista de tabs (`closedChatIds`, solo en memoria). Se puede volver a ver
  recargando la página, que es un límite conocido, no un bug.
- **Se sacó el toggle de licencia (`toggle-license`) y `switch-user`.** Ningún botón los
  disparaba (verificado con grep antes de tocar nada). `licenseKind` es una propiedad del `Org`
  real en la spec, no algo que un usuario deba poder cambiar desde la UI de un prototipo.
- **`clear-chat` se eliminó** por el mismo motivo (sin UI que lo dispare) y porque tampoco hay
  op para borrar mensajes.
- **`ask(body, agentId)` agrega al agente como participante del thread si hace falta**
  (`thread.participant.add`) antes de mandar el `message.create`, en la misma llamada a
  `mutate`. Es lo que hace que `MockClient.maybeScheduleAgentReply` (ya existente, sin cambios)
  encuentre un agente configurado y conteste, incluso en threads de proyecto/archivo que no
  tenían agente asignado en el fixture.
- **Las anotaciones de archivo (`usedByTaskIds`, `modifierId`, `pr`, `agentNote`, `activity`)
  se derivan de `Entities`/`Presence` en `selectors.ts`, no vienen del `GitPort`.** Son
  metadata de producto (qué tarea usa este archivo, quién lo está tocando ahora, qué dijo un
  agente sobre él), no algo que un repositorio git sepa. `GitPort` solo da árbol/contenido/diff.

## Notas de implementación

- El `client` es un singleton por módulo (`client/index.ts`). Los tests de integración
  (`workspace.test.tsx`) hacen `vi.resetModules()` + `import()` dinámico por test para no
  compartir el estado de `MockClient` (ni la sesión que persiste en `localStorage`) entre
  tests.
- El store no aplica ops optimistamente: llama `client.mutate(...)` y espera a que la propia
  suscripción (`onOps`) traiga el op de vuelta. Con `MockClient` eso tarda un `setTimeout(0)`;
  con un server real será la latencia de red. Si en algún momento se necesita que se sienta
  instantáneo antes de esa fase, ahí es donde se agregaría aplicación optimista con
  deduplicación por `clientId`.
- `docs/frontend-improvements.md` (sin commitear todavía en el momento de escribir esto) tiene
  una lista de mejoras de UX/rendimiento sobre este mismo store — vale la pena revisarlo antes
  de tocar `selectors.ts` de nuevo, para no pisar ese trabajo.

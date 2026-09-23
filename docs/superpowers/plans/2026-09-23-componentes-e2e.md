# Componentes de punta a punta (fase 8): plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usar superpowers:executing-plans (el usuario pidió implementación inline, sin subagentes; ver memoria `inline-implementation`). Los pasos usan checkboxes (`- [ ]`) para el seguimiento.

**Objetivo:** que Tasks, TaskDetail, Team, Chat, Overview y Activity funcionen de punta a punta en la desktop contra el server con Postgres, sin datos inventados.

**Arquitectura:** primero un corte de contrato (8.0) que alinea tipos y payloads del frontend, el bridge y el server con `shared/api.md` y rearma la base de tests del frontend con un cliente falso que solo vive en tests. Después, un corte por vista (8.1 a 8.4) que agrega la UI de escritura sobre el vocabulario de ops existente; 8.2 extiende el puerto `WorkspaceClient` con las llamadas REST de org. 8.5 limpia restos del prototipo y actualiza el roadmap.

**Stack:** React 19 + TypeScript + Vite + Vitest (jsdom, Testing Library) en `frontend/`; Go + Wails v3 beta.17 en `desktop/`; Go + chi + Postgres en `server/`.

**Spec:** `docs/superpowers/specs/2026-09-23-componentes-e2e-design.md`

## Restricciones globales

- Nada de datos inventados: sin usuarios sembrados, sin texto de relleno en tareas, sin presencia ni actividad falsas. Los tests crean lo que necesitan con ids genéricos (`user-1`, `task-1`) dentro del test.
- `shared/api.md` y `shared/entities.md` mandan. Si el código no coincide, cambia el código. Si el spec está mal o incompleto, cambia en el mismo corte y el commit lo dice.
- Un corte, un commit, en la rama `fase-8-componentes`. Commits en español, conventional commits, con la línea `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Sin backend nuevo: el server solo cambia si no cumple su spec.
- Fuera de alcance: Project y Git (fase 3b), ejecución de agentes (fase 6), typing, no leídos y menciones (fase 5), rediseño visual.
- Los textos de la UI siguen en inglés, como el resto de la app (los textos de eventos los genera el server en inglés).

## Foco de revisión

Casos que el spec implica y que ningún test de corte cubre por sí solo; cada uno tiene su test en la tarea indicada:

1. **Eco del server de una op optimista:** la op vuelve por `onOps` con `seq`; aplicarla dos veces no duplica tareas, ítems ni eventos (test en Tarea 1).
2. **Título vacío o solo espacios** al crear una tarea o renombrarla: no se manda ninguna op (test en Tarea 2).
3. **Arranque sin chats ni compañeros:** abrir la app no crea threads automáticamente, y "New chat" queda deshabilitado si no hay otras personas en el workspace (test en Tarea 4).
4. **Usuario sin rol de admin** en Team: no ve el form de crear agente ni el de invitar (test en Tarea 3).
5. **Snapshot con listas vacías** tal como lo manda el server (`[]` en todas): `fromSnapshot` arma un estado usable y las vistas muestran estados vacíos (test en Tarea 1 y Tarea 5).

## Mapa de archivos

Crear:
- `frontend/src/test/builders.ts`: builders de DTOs, entidades y ops con ids genéricos.
- `frontend/src/test/fakeClient.ts`: `WorkspaceClient` en memoria, vacío, solo para tests.
- `frontend/src/domain/snapshot.test.ts`, `frontend/src/domain/apply.test.ts`.
- `frontend/src/store/workspace.test.tsx`: tests de provider y de re-renders (recuperados de `5f35358^` y adaptados).
- `frontend/src/store/tasks.test.tsx`, `frontend/src/store/chat.test.tsx`, `frontend/src/views/Team.test.tsx`, `frontend/src/views/empty.test.tsx`.

Modificar:
- `shared/api.md`: payloads de `thread.create` y `message.create`; puerto extendido (8.2).
- `frontend/src/domain/ops.ts`, `frontend/src/domain/apply.ts`: sacar `task.create.checklist`.
- `frontend/src/store/workspace.tsx`: acciones de tareas, checklist, chat; sin auto-crear chats; sin `agent-state`.
- `frontend/src/store/selectors.ts`, `frontend/src/types.ts`: la tarea expone ítems de checklist con id.
- `frontend/src/views/Tasks.tsx`, `TaskDetail.tsx`, `Team.tsx`, `Chat.tsx`, `Overview.tsx`, `Activity.tsx`; `frontend/src/components/ChatTabs.tsx`, `Overlays.tsx`, `BootScreen.tsx`.
- `frontend/src/client/types.ts`, `bridgeClient.ts`, `httpClient.ts`: métodos de org.
- `desktop/internal/bridge/bridge.go`, `bridge_test.go`; `desktop/internal/syncsvc/workspace.go`; `desktop/internal/fakeserver/*.go`; `desktop/internal/shell/bridgeshim.go` (lista `Methods`).
- `docs/ROADMAP.md`, `docs/PENDIENTES.md`.

Resultados de la auditoría de contrato ya hecha al escribir este plan (entrada de la Tarea 1):

| # | Desfase | Dónde | Arreglo |
| --- | --- | --- | --- |
| C1 | `task.create` lleva `checklist?: string[]`; el spec no lo tiene y el server lo ignora, así que el frontend crea ítems locales que nunca existen en el server | `frontend/src/domain/ops.ts:41`, `apply.ts:150` | sacar del frontend |
| C2 | `thread.create` acepta `agentId?`, `model?`, `branch?` (crean el `chat_config`) en server y frontend; el spec no los lista | `shared/api.md` tabla de ops | corregir el spec |
| C3 | `message.create.authorKind` es opcional en server y frontend; el spec lo lista como obligatorio | `shared/api.md` | corregir el spec (`authorKind?`) |
| C4 | Eventos: el server solo difunde ops; el frontend deriva los mismos eventos localmente (`apply.ts:53` espeja `server/internal/ops/events.go`, mismo id `ev_<opId>`) | — | sin arreglo; 8.4 no necesita backend. Queda fijado con un test |
| C5 | (ya arreglado en `b53e577`) `orgMemberships`/`workspaceMemberIds` no están en el snapshot | — | — |
| C6 | (ya arreglado en `1809a3d`) `payloadOf` desarmaba arrays de eventos | — | — |

---

### Tarea 1: Contrato y base de tests (corte 8.0)

**Archivos:**
- Crear: `frontend/src/test/builders.ts`, `frontend/src/test/fakeClient.ts`, `frontend/src/test/boot.tsx`, `frontend/src/domain/snapshot.test.ts`, `frontend/src/domain/apply.test.ts`, `frontend/src/store/workspace.test.tsx`
- Modificar: `frontend/src/domain/ops.ts:35-42`, `frontend/src/domain/apply.ts:140-170`, `frontend/src/store/workspace.tsx:685-697`, `shared/api.md` (tabla de ops)

**Interfaces:**
- Produce `frontend/src/test/builders.ts`:
  - `snapshotDTO(overrides?: Partial<SnapshotDTO>): SnapshotDTO`: workspace `ws-1`, org `org-1`, `users: [user('user-1')]`, todas las demás listas `[]`, `seq: 0`.
  - `user(id: string, name = id): User`
  - `session(userId = 'user-1', role: OrgRole = 'owner'): Session`
  - `serverOp<K extends OpName>(op: K, entityId: string, payload: OpPayloads[K], seq: number, actorId = 'user-1'): Op<K>`
- Produce `frontend/src/test/fakeClient.ts`:
  - `class FakeClient implements WorkspaceClient` con `kind = 'bridge'`, campos públicos `sessionValue: Session | null`, `snapshotValue: SnapshotDTO`, `mutated: AnyOp[][]`, `handlers: SubscriptionHandlers | null`, y `echo(ops: AnyOp[])`, que llama `handlers.onOps` con `seq` asignado.
- Produce `frontend/src/test/boot.tsx` (única firma, la usan todas las tareas):
  - `bootWorkspace(overrides?: Partial<SnapshotDTO>, child?: ReactNode, opts?: { role?: OrgRole; memberId?: string }): Promise<{ store: Store; client: FakeClient; unmount: () => void }>`: toma el `FakeClient` del módulo mockeado (`(await import('../client')).client`), le pone `sessionValue = session('user-1', opts.role ?? 'owner')` y `snapshotValue = snapshotDTO(overrides)`, renderiza `WorkspaceProvider` con un `Probe` y `child`, espera el store listo y, si hay `opts.memberId`, despacha `open-member`.
  - Cada archivo de test declara el bloque `vi.mock('../client', ...)` del Paso 6 (vitest lo eleva por archivo, no se puede compartir).

- [ ] **Paso 1: tests de contrato que fallan**

`frontend/src/domain/apply.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { applyOps } from './apply'
import { fromSnapshot } from './snapshot'
import { serverOp, snapshotDTO } from '../test/builders'

const viewer = { userId: 'user-1', orgRole: 'owner' as const }

describe('applyOps with server-shaped ops', () => {
  it('task.create creates only what the server creates (no local checklist)', () => {
    const base = fromSnapshot(snapshotDTO(), viewer)
    const op = serverOp('task.create', 'task-1', { title: 'Write spec', checklist: ['x'] } as never, 1)
    const next = applyOps(base, [op])
    expect(next.tasks['task-1']?.title).toBe('Write spec')
    expect(next.checklistByTask['task-1'] ?? []).toEqual([])
    expect(Object.keys(next.checklistItems)).toEqual([])
  })

  it('applying the server echo of an op twice does not duplicate anything', () => {
    const base = fromSnapshot(snapshotDTO(), viewer)
    const create = serverOp('task.create', 'task-1', { title: 'Once' }, 1)
    const item = serverOp('checklist.add', 'item-1', { taskId: 'task-1', text: 'step' }, 2)
    const once = applyOps(base, [create, item])
    const twice = applyOps(once, [create, item])
    expect(twice.taskOrder).toEqual(['task-1'])
    expect(twice.checklistByTask['task-1']).toEqual(['item-1'])
    expect(twice.events.filter((e) => e.id === `ev_${create.id}`)).toHaveLength(1)
  })

  it('derives the same event id and text the server writes (C4)', () => {
    const base = fromSnapshot(snapshotDTO(), viewer)
    const op = serverOp('task.create', 'task-1', { title: 'Ship' }, 1)
    const [event] = applyOps(base, [op]).events
    expect(event).toMatchObject({ id: `ev_${op.id}`, verb: 'task.create', text: 'created “Ship”', taskId: 'task-1' })
  })
})
```

`frontend/src/domain/snapshot.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { fromSnapshot } from './snapshot'
import { snapshotDTO, user } from '../test/builders'

describe('fromSnapshot', () => {
  it('accepts the server wire shape with every list empty', () => {
    const entities = fromSnapshot(snapshotDTO(), { userId: 'user-1', orgRole: 'owner' })
    expect(entities.workspace.id).toBe('ws-1')
    expect(entities.taskOrder).toEqual([])
    expect(entities.workspaceMemberIds).toEqual(['user-1'])
    expect(entities.orgMemberships).toEqual([{ orgId: 'org-1', userId: 'user-1', role: 'owner' }])
  })

  it('treats every snapshot user as a workspace member', () => {
    const dto = snapshotDTO({ users: [user('user-1'), user('user-2')] })
    const entities = fromSnapshot(dto, { userId: 'user-2', orgRole: 'member' })
    expect(entities.workspaceMemberIds).toEqual(['user-1', 'user-2'])
    expect(entities.orgMemberships[0]).toMatchObject({ userId: 'user-2', role: 'member' })
  })
})
```

- [ ] **Paso 2: escribir los builders** (sin ellos los tests no compilan)

`frontend/src/test/builders.ts`:

```ts
/** Test data built inside each test with generic ids. Never import this from app code. */
import type { Session, SnapshotDTO } from '../client/types'
import type { Op, OpName, OpPayloads } from '../domain/ops'
import { entityTypeFor } from '../domain/ops'
import type { OrgRole, User } from '../domain/types'

const at = '2026-01-01T00:00:00Z'

export function user(id: string, name = id): User {
  return { id, email: `${id}@example.test`, name, initials: name.slice(0, 2).toUpperCase(), title: null, avatarUrl: null }
}

export function snapshotDTO(overrides: Partial<SnapshotDTO> = {}): SnapshotDTO {
  return {
    seq: 0,
    workspace: { id: 'ws-1', orgId: 'org-1', name: 'Workspace', repoUrl: null, defaultBranch: 'main' },
    org: { id: 'org-1', name: 'Org', slug: 'org', licenseKind: 'standard' },
    users: [user('user-1')],
    agents: [], tasks: [], taskAssignees: [], checklistItems: [], taskFiles: [], taskChanges: [],
    taskTests: [], pullRequests: [], threads: [], threadParticipants: [], threadContexts: [],
    chatConfigs: [], messages: [], threadReads: [], events: [], reviewDecisions: [], integrations: [],
    ...overrides,
  }
}

export function session(userId = 'user-1', role: OrgRole = 'owner'): Session {
  const dto = snapshotDTO()
  return { user: user(userId), orgs: [{ ...dto.org, role }], workspaces: [{ ...dto.workspace, role }] }
}

let n = 0
export function serverOp<K extends OpName>(op: K, entityId: string, payload: OpPayloads[K], seq: number, actorId = 'user-1'): Op<K> {
  n += 1
  return { id: `op-${n}`, seq, op, entityType: entityTypeFor(op), entityId, payload, actorId, actorKind: 'user', at }
}
```

Si `User` o `entityTypeFor` tienen otra forma en `domain/types.ts` o `domain/ops.ts`, ajustar el builder a esa forma. No cambiar los tipos para que encaje el builder. Si `entityTypeFor` no está exportada, exportarla (es la función que ya usa `makeOp`).

- [ ] **Paso 3: correr y ver que falla**

Run: `cd frontend && npx vitest run src/domain`
Expected: FAIL en `task.create creates only what the server creates` (hoy `apply.ts:150` crea ítems desde `payload.checklist`).

- [ ] **Paso 4: arreglar C1**

En `frontend/src/domain/ops.ts`, dentro de `'task.create'`, borrar la línea `checklist?: string[]`.

En `frontend/src/domain/apply.ts`, en `applyTaskCreate`, borrar la construcción de `checklist` desde `payload.checklist` y las claves `checklistItems`/`checklistByTask` que la usan, de modo que la función solo cree la tarea, sus assignees y el evento. Resultado esperado de la parte final:

```ts
  return withEvent(
    {
      ...entities,
      tasks: { ...entities.tasks, [task.id]: task },
      taskOrder: [task.id, ...entities.taskOrder.filter((id) => id !== task.id)],
      assigneesByTask: { ...entities.assigneesByTask, [task.id]: assignees },
    },
    op,
  )
```

(mantener los nombres locales `task` y `assignees` que ya use la función).

En `frontend/src/store/workspace.tsx`, acción `create-task`, sacar `checklist: ['Write the first step'],` (el resto de `create-task` se rehace en la Tarea 2).

- [ ] **Paso 5: arreglar C2 y C3 en el spec**

En `shared/api.md`, tabla "Op vocabulary", reemplazar las filas:

```
| `thread.create` | thread | `kind`, `subjectId?`, `title?`, `visibility`, `participantIds?`, `agentId?`, `model?`, `branch?` (the last three create the chat config of a `chat` thread) |
```

```
| `message.create` | message | `threadId`, `body`, `authorKind?` (defaults to the actor's kind) |
```

Verificar el default leyendo `server/internal/ops/message.go` antes de escribir "defaults to the actor's kind"; si el server hace otra cosa, describir eso.

- [ ] **Paso 6: cliente falso para tests**

`frontend/src/test/fakeClient.ts`:

```ts
/** In-memory WorkspaceClient for tests only. Starts empty; tests fill it. */
import { vi } from 'vitest'
import type { Session, SnapshotDTO, SubscriptionHandlers, WorkspaceClient } from '../client/types'
import type { AnyOp } from '../domain/ops'
import { session, snapshotDTO } from './builders'

export class FakeClient implements WorkspaceClient {
  readonly kind = 'bridge' as const
  sessionValue: Session | null = session()
  snapshotValue: SnapshotDTO = snapshotDTO()
  mutated: AnyOp[][] = []
  handlers: SubscriptionHandlers | null = null
  private seq = 0

  session = async () => this.sessionValue
  signIn = async () => this.sessionValue ?? session()
  signOut = async () => {}
  snapshot = vi.fn(async () => this.snapshotValue)
  mutate = async (_ws: string, ops: AnyOp[]) => {
    this.mutated.push(ops)
  }
  subscribe = (_ws: string, handlers: SubscriptionHandlers) => {
    this.handlers = handlers
    handlers.onStatus('live')
    return () => {
      this.handlers = null
    }
  }
  publishPresence = () => {}
  typing = () => {}
  git = {
    tree: vi.fn(async () => ({ name: '', path: '', kind: 'dir' as const, children: [] })),
    file: vi.fn(async (path: string) => ({ path, content: '' })),
    diff: vi.fn(async () => []),
    status: vi.fn(async () => ({ branch: 'main', files: [] })),
    branches: vi.fn(async () => ['main']),
    head: vi.fn(async () => 'sha-1'),
  }

  /** Delivers ops as the server would: same ids, with a seq. */
  echo(ops: AnyOp[]) {
    this.handlers?.onOps(ops.map((op) => ({ ...op, seq: (this.seq += 1) })))
  }
}
```

Ajustar las formas de `git.*` a los tipos reales de `GitFileNode`, `GitFile` y `GitStatus` en `client/types.ts` si difieren.

Cómo lo usan los tests (el singleton de `client/index.ts` tira error sin bridge, por eso se mockea el módulo):

```ts
import { FakeClient } from '../test/fakeClient'
const fake = vi.hoisted(() => ({ client: null as unknown as FakeClient }))
vi.mock('../client', async () => {
  const { FakeClient } = await import('../test/fakeClient')
  fake.client = new FakeClient()
  return { client: fake.client }
})
```

- [ ] **Paso 7: recuperar los tests de provider y de re-renders**

Traer el archivo borrado y adaptarlo:

```bash
git show 5f35358^:frontend/src/store/workspace.test.tsx > frontend/src/store/workspace.test.tsx
```

Reglas de adaptación, todas obligatorias:
- Reemplazar la carga de `MockClient` y `localStorage` por el bloque `vi.mock('../client', ...)` del Paso 6, y `freshWorkspace()`/`bootWorkspace()` locales por `bootWorkspace` de `../test/boot` (escribir `boot.tsx` en este paso a partir del `bootWorkspace` del archivo recuperado). Cada test arranca con `vi.resetModules()` para tener un `FakeClient` nuevo.
- Borrar los tests que dependen de datos del mock: `boots from the mock client and renders real workspace data` y `send posts a message into the project thread...`. En su lugar va uno nuevo: `boots from the client snapshot and renders the workspace name`, que pone `snapshotValue = snapshotDTO({ workspace: { ...snapshotDTO().workspace, name: 'Espacio' } })` y espera `workspace-name` = `Espacio`.
- `create-task adds a task the client echoes back through onOps`: después del dispatch, tomar `fake.client.mutated.at(-1)` y llamar `fake.client.echo(ops)`; esperar una sola tarea.
- Los tests de Git, conexión y re-renders (7.6, 7.7, 7.8) se mantienen, cambiando solo cómo se obtiene el cliente. Donde el test original esperaba el eco con `setTimeout` del mock, llamar `fake.client.echo` o `fake.client.handlers!.onPresence([...])` directamente.
- Todo id de usuario, tarea o chat creado en estos tests usa `user-1`, `task-1`, `chat-1`.

- [ ] **Paso 8: correr todo**

Run: `cd frontend && npx tsc -b && npm test -- --run`
Expected: PASS, incluido `does not re-render Sidebar or Overview when set-chat-draft fires`.

Run: `cd server && go test ./internal/ops/...` (sin cambios de server; confirma que el spec corregido describe lo que el server ya hace).
Expected: PASS

- [ ] **Paso 9: check manual** (lo corre el usuario)

Rebuild con `desktop/scripts/build-frontend.sh`, abrir la app una vez: llega a Live, cerrar y reabrir: sigue en Live, sin pantalla negra.

- [ ] **Paso 10: commit**

```bash
git add shared/api.md frontend/src
git commit -m "fix: alinear el contrato de ops con shared/api.md y rearmar los tests del frontend

- C1 task.create ya no manda checklist (el server lo ignoraba y quedaban ítems solo locales)
- C2 api.md: thread.create documenta agentId/model/branch del chat config
- C3 api.md: message.create.authorKind es opcional
- C4 los eventos llegan en vivo por derivación local, igual a la del server (test)
- cliente falso solo para tests; vuelven los tests de provider y de re-renders (7.5-7.8)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 2: Tasks y TaskDetail (corte 8.1)

**Archivos:**
- Modificar: `frontend/src/store/workspace.tsx` (tipo `Action` y reducer), `frontend/src/store/selectors.ts:120-151`, `frontend/src/types.ts:87-102`, `frontend/src/views/Tasks.tsx`, `frontend/src/views/TaskDetail.tsx`, `frontend/src/components/Overlays.tsx` (prompt `create-task`, `assign-*`)
- Crear: `frontend/src/store/tasks.test.tsx`

**Interfaces:**
- Consume: `FakeClient`, `snapshotDTO`, `user` (Tarea 1).
- Produce, en `Action`:
  - `{ type: 'create-task'; title: string }`: sin `assigneeId`.
  - `{ type: 'update-task'; taskId: string; patch: { title?: string; description?: string; branch?: string | null } }`
  - `{ type: 'unassign'; taskId: string; memberId: string }`
  - `{ type: 'add-checklist-item'; taskId: string; text: string }`
  - `{ type: 'update-checklist-item'; itemId: string; patch: { text?: string; done?: boolean } }`
  - `{ type: 'remove-checklist-item'; itemId: string }`
  - `{ type: 'move-checklist-item'; taskId: string; itemId: string; toIndex: number }`
- Produce en el tipo de vista `Task` (`types.ts`): `checklist: { id: string; text: string; done: boolean }[]`, en lugar de `remaining: string[]`.

- [ ] **Paso 1: tests que fallan** (`frontend/src/store/tasks.test.tsx`, con el bloque `vi.mock` de la Tarea 1 al principio y `bootWorkspace` importado de `../test/boot`)

```tsx
it('create-task sends only the typed title, trimmed, with status backlog', async () => {
  const { store, client } = await bootWorkspace()
  await act(() => store.dispatch({ type: 'create-task', title: '  Ship it  ' }))
  const [op] = client.mutated.at(-1)!
  expect(op).toMatchObject({ op: 'task.create', payload: { title: 'Ship it', status: 'backlog' } })
  expect(op.payload).not.toHaveProperty('description')
  expect(op.payload).not.toHaveProperty('assigneeIds')
})

it('create-task and update-task ignore an empty or blank title', async () => {
  const { store, client } = await bootWorkspace()
  await act(() => store.dispatch({ type: 'create-task', title: '   ' }))
  await act(() => store.dispatch({ type: 'update-task', taskId: 'task-1', patch: { title: ' ' } }))
  expect(client.mutated).toEqual([])
})

it('checklist actions map to checklist ops with positions', async () => {
  const { store, client } = await bootWorkspace({
    tasks: [task('task-1')],
    checklistItems: [item('item-1', 'task-1', 0), item('item-2', 'task-1', 1)],
  })
  await act(() => store.dispatch({ type: 'add-checklist-item', taskId: 'task-1', text: 'third' }))
  await act(() => store.dispatch({ type: 'update-checklist-item', itemId: 'item-1', patch: { done: true } }))
  await act(() => store.dispatch({ type: 'move-checklist-item', taskId: 'task-1', itemId: 'item-2', toIndex: 0 }))
  await act(() => store.dispatch({ type: 'remove-checklist-item', itemId: 'item-1' }))
  expect(client.mutated.flat().map((o) => [o.op, o.entityId, o.payload])).toEqual([
    ['checklist.add', expect.any(String), { taskId: 'task-1', text: 'third', position: 2 }],
    ['checklist.update', 'item-1', { done: true }],
    ['checklist.update', 'item-2', { position: 0 }],
    ['checklist.update', 'item-1', { position: 1 }],
    ['checklist.remove', 'item-1', {}],
  ])
})

it('unassign sends task.unassign', async () => {
  const { store, client } = await bootWorkspace({ tasks: [task('task-1')] })
  await act(() => store.dispatch({ type: 'unassign', taskId: 'task-1', memberId: 'user-1' }))
  expect(client.mutated.at(-1)![0]).toMatchObject({ op: 'task.unassign', entityId: 'task-1', payload: { actorId: 'user-1' } })
})
```

Agregar a `builders.ts` los helpers que usan estos tests:

```ts
export function task(id: string, overrides: Partial<Task> = {}): Task {
  return { id, workspaceId: 'ws-1', seq: 1, title: id, description: '', status: 'backlog', progress: 0, branch: null, createdBy: 'user-1', createdAt: at, updatedAt: at, ...overrides }
}
export function item(id: string, taskId: string, position: number, text = id): ChecklistItem {
  return { id, taskId, text, done: false, position, createdAt: at, updatedAt: at }
}
```

(con `Task` y `ChecklistItem` de `domain/types.ts`; ajustar campos a la forma real).

- [ ] **Paso 2: correr y ver que falla**

Run: `cd frontend && npx vitest run src/store/tasks.test.tsx`
Expected: FAIL (acciones inexistentes y `create-task` con descripción).

- [ ] **Paso 3: implementar las acciones** en el reducer de `workspace.tsx`, reemplazando `create-task` y sumando las nuevas:

```ts
      case 'create-task': {
        const title = action.title.trim()
        if (!title) return
        const id = localId('task')
        mutate([makeOp(author(), 'task.create', id, { title, status: 'backlog' })])
        setUi((prev) => ({ ...prev, view: 'tasks', taskId: id, focus: { type: 'task', id }, prompt: null, paletteOpen: false }))
        return
      }
      case 'update-task': {
        const patch = { ...action.patch }
        if (patch.title !== undefined) {
          patch.title = patch.title.trim()
          if (!patch.title) return
        }
        mutate([makeOp(author(), 'task.update', action.taskId, patch)])
        return
      }
      case 'unassign':
        mutate([makeOp(author(), 'task.unassign', action.taskId, { actorId: action.memberId })])
        return
      case 'add-checklist-item': {
        const text = action.text.trim()
        if (!text) return
        const position = (entities.checklistByTask[action.taskId] ?? []).length
        mutate([makeOp(author(), 'checklist.add', localId('item'), { taskId: action.taskId, text, position })])
        return
      }
      case 'update-checklist-item': {
        const patch = { ...action.patch }
        if (patch.text !== undefined) {
          patch.text = patch.text.trim()
          if (!patch.text) return
        }
        mutate([makeOp(author(), 'checklist.update', action.itemId, patch)])
        return
      }
      case 'remove-checklist-item':
        mutate([makeOp(author(), 'checklist.remove', action.itemId, {})])
        return
      case 'move-checklist-item': {
        const ids = [...(entities.checklistByTask[action.taskId] ?? [])]
        const from = ids.indexOf(action.itemId)
        if (from < 0 || from === action.toIndex) return
        ids.splice(from, 1)
        ids.splice(action.toIndex, 0, action.itemId)
        const moved = ids
          .map((id, position) => ({ id, position }))
          .filter(({ id, position }) => entities.checklistItems[id]?.position !== position)
        mutate(moved.map(({ id, position }) => makeOp(author(), 'checklist.update', id, { position })))
        return
      }
```

Sacar `assigneeId` de `create-task` en el tipo `Action` y en `Overlays.tsx` (el prompt `create-task` solo manda `title`).

- [ ] **Paso 4: el selector expone el checklist con ids**

En `types.ts`, dentro de `Task`, reemplazar `remaining: string[]` por `checklist: { id: string; text: string; done: boolean }[]`. En `selectors.ts` `buildTask`, reemplazar el cálculo de `remaining` por:

```ts
  const checklist = (entities.checklistByTask[task.id] ?? [])
    .map((id) => entities.checklistItems[id])
    .filter(Boolean)
    .map((item) => ({ id: item.id, text: item.text, done: item.done }))
```

y devolver `checklist` en lugar de `remaining`. Correr `npx tsc -b` y arreglar cada uso de `remaining` (hoy `TaskDetail.tsx` y cualquier otro que reporte `tsc`) pasando a `checklist.filter((c) => !c.done)`.

- [ ] **Paso 5: UI de TaskDetail**

En `views/TaskDetail.tsx`:
- Título: `<input className="task-title-input" defaultValue={task.title} key={task.title} onBlur={(e) => e.target.value !== task.title && dispatch({ type: 'update-task', taskId: task.id, patch: { title: e.target.value } })} />` en lugar del `<h1>`.
- Descripción: `<textarea defaultValue={task.description} key={task.description} placeholder="Add a description" onBlur={...update-task description} />` en lugar del `<p>`.
- Branch: input igual, que manda `branch: value.trim() || null`.
- Participantes: cada `MemberChip` suma un botón `×` con `aria-label={`Unassign ${member.name}`}` que despacha `unassign`.
- Checklist (reemplaza "Still open"): sección `Checklist` con cada ítem como checkbox (`update-checklist-item` done), input de texto (onBlur → `update-checklist-item` text), botones `↑`/`↓` (`move-checklist-item` a índice ±1, deshabilitados en los extremos) y `×` (`remove-checklist-item`); al final, un input "Add item" que con Enter despacha `add-checklist-item` y se vacía.

En `views/Tasks.tsx`: cuando `workspace.tasks.length === 0`, en lugar de la lista mostrar `<div className="empty">No tasks yet.</div>` junto al botón "New task" existente; cuando el filtro no deja filas, `<div className="empty">No tasks in this state.</div>`.

- [ ] **Paso 6: test de la vista**

Agregar a `tasks.test.tsx`:

```tsx
it('Tasks shows an empty state when there are no tasks', async () => {
  const { Tasks } = await import('../views/Tasks')
  await bootWorkspace({}, <Tasks />)
  expect(screen.getByText('No tasks yet.')).toBeTruthy()
})
```



- [ ] **Paso 7: correr**

Run: `cd frontend && npx tsc -b && npm test -- --run`
Expected: PASS

- [ ] **Paso 8: check manual** (usuario): crear una tarea, editar título, descripción, estado, branch, checklist (agregar, tildar, editar, mover, borrar) y asignar/desasignar; cerrar y reabrir la app: todo igual. Con una segunda instancia abierta (`go run ./cmd/teamup` otra vez), ver cada cambio llegar en vivo.

- [ ] **Paso 9: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): tareas editables de punta a punta (fase 8.1)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 3: Team (corte 8.2)

**Archivos:**
- Modificar: `shared/api.md` (sección del puerto `WorkspaceClient`), `frontend/src/client/types.ts`, `frontend/src/client/bridgeClient.ts`, `frontend/src/client/httpClient.ts`, `frontend/src/views/Team.tsx`, `frontend/src/components/BootScreen.tsx`, `frontend/src/store/workspace.tsx` (sacar `agent-state`, exponer `orgRole` y `reloadSnapshot`), `desktop/internal/bridge/bridge.go`, `desktop/internal/bridge/bridge_test.go`, `desktop/internal/syncsvc/workspace.go`, `desktop/internal/fakeserver/*.go`, `desktop/internal/shell/bridgeshim.go`
- Crear: `frontend/src/views/Team.test.tsx`

**Interfaces:**
- Produce en `WorkspaceClient` (`client/types.ts`):

```ts
export type OrgMember = { user: User; role: OrgRole }
export type AgentInput = { name: string; initials: string; provider: string; model: string; label?: string | null; systemPrompt?: string | null }
export type Invitation = { invitation: { id: string; orgId: string; email: string; role: OrgRole; expiresAt: string }; token: string }

  listMembers(orgId: string): Promise<OrgMember[]>
  listAgents(orgId: string): Promise<Agent[]>
  createAgent(orgId: string, input: AgentInput): Promise<Agent>
  createInvitation(orgId: string, email: string, role: OrgRole): Promise<Invitation>
  acceptInvitation(token: string): Promise<{ org: Org; role: OrgRole }>
```

  Verificar los campos de `AgentInput` e `Invitation` contra `server/internal/api/tenancy.go` (`handleCreateAgent`, `handleCreateInvitation`) y usar exactamente los que el server lee y devuelve.
- Produce en el bridge Go: `ListMembers(orgID string) (json.RawMessage, error)`, `ListAgents(orgID string) (json.RawMessage, error)`, `CreateAgent(orgID, inputJSON string) (json.RawMessage, error)`, `CreateInvitation(orgID, email, role string) (json.RawMessage, error)`, `AcceptInvitation(token string) (json.RawMessage, error)`.
- Produce en `syncsvc`: `func (w *Workspace) Refresh(ctx context.Context) error`: trae el snapshot del server, lo guarda y emite `teamup:status` con `resync: true`.

- [ ] **Paso 1: tests Go que fallan**

En `desktop/internal/fakeserver`, registrar en `New`:

```go
	mux.HandleFunc("GET /v1/orgs/{orgId}/members", s.authorized(s.handleOrg))
	mux.HandleFunc("GET /v1/orgs/{orgId}/agents", s.authorized(s.handleOrg))
	mux.HandleFunc("POST /v1/orgs/{orgId}/agents", s.authorized(s.handleOrg))
	mux.HandleFunc("POST /v1/orgs/{orgId}/invitations", s.authorized(s.handleOrg))
	mux.HandleFunc("POST /v1/invitations/accept", s.authorized(s.handleOrg))
```

con un handler que registra `method path body` en `s.orgCalls []string` (bajo `s.mu`) y responde `{"ok":true,"path":"<path>"}` (201 en POST, 200 en GET), más el getter `func (s *Server) OrgCalls() []string`.

En `bridge_test.go`:

```go
func TestOrgCallsReachTheServer(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.ListMembers("org-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.CreateAgent("org-1", `{"name":"Rev","initials":"R","provider":"Claude","model":"Opus"}`); err != nil {
		t.Fatal(err)
	}
	if _, err := b.CreateInvitation("org-1", "a@example.test", "member"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.AcceptInvitation("tok-1"); err != nil {
		t.Fatal(err)
	}
	want := []string{
		`GET /v1/orgs/org-1/members `,
		`POST /v1/orgs/org-1/agents {"name":"Rev","initials":"R","provider":"Claude","model":"Opus"}`,
		`POST /v1/orgs/org-1/invitations {"email":"a@example.test","role":"member"}`,
		`POST /v1/invitations/accept {"token":"tok-1"}`,
	}
	if got := srv.OrgCalls(); !slices.Equal(got, want) {
		t.Fatalf("calls = %q", got)
	}
}

func TestCreateAgentRefreshesOpenWorkspaces(t *testing.T) {
	srv := fakeserver.New(t)
	b, rec := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	before := srv.SnapshotCalls()
	if _, err := b.CreateAgent("org-1", `{"name":"Rev","initials":"R","provider":"Claude","model":"Opus"}`); err != nil {
		t.Fatal(err)
	}
	if srv.SnapshotCalls() != before+1 {
		t.Fatalf("snapshot calls = %d, want %d", srv.SnapshotCalls(), before+1)
	}
	if !slices.ContainsFunc(rec.statuses(), func(s syncsvc.Status) bool { return s.Resync }) {
		t.Fatalf("no resync status: %v", rec.statuses())
	}
}

func TestCreateAgentRejectsNonObjectInput(t *testing.T) {
	b, _ := signedInBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	_, err := b.CreateAgent("org-1", `[]`)
	assertCode(t, err, "bad_request")
}
```

Actualizar `TestMethodSetMatchesBridgeApi`: la lista `want` suma `AcceptInvitation`, `CreateAgent`, `CreateInvitation`, `ListAgents`, `ListMembers`, en orden alfabético.

- [ ] **Paso 2: correr y ver que falla**

Run: `cd desktop && go test ./internal/bridge/`
Expected: FAIL (métodos inexistentes).

- [ ] **Paso 3: implementar**

`desktop/internal/syncsvc/workspace.go`:

```go
// Refresh refetches the snapshot after a change that does not travel as an op (agents,
// memberships) and tells the frontend to reload it.
func (w *Workspace) Refresh(ctx context.Context) error {
	if _, err := w.fetchSnapshot(ctx); err != nil {
		return err
	}
	w.status(Status{Status: "syncing", Resync: true})
	w.status(Status{Status: "live"})
	return nil
}
```

`desktop/internal/bridge/bridge.go`:

```go
func (b *Bridge) ListMembers(orgID string) (json.RawMessage, error) {
	return b.org(http.MethodGet, "/v1/orgs/"+url.PathEscape(orgID)+"/members", nil)
}

func (b *Bridge) ListAgents(orgID string) (json.RawMessage, error) {
	return b.org(http.MethodGet, "/v1/orgs/"+url.PathEscape(orgID)+"/agents", nil)
}

// CreateAgent creates an org agent and refreshes every open workspace: agents are not
// op-driven, so the snapshot is the only way the frontend learns about them.
func (b *Bridge) CreateAgent(orgID, inputJSON string) (json.RawMessage, error) {
	var input map[string]any
	if err := json.Unmarshal([]byte(inputJSON), &input); err != nil || input == nil {
		return nil, &Error{Code: "bad_request", Message: "agent must be a JSON object"}
	}
	out, err := b.org(http.MethodPost, "/v1/orgs/"+url.PathEscape(orgID)+"/agents", input)
	if err != nil {
		return nil, err
	}
	b.refreshWorkspaces()
	return out, nil
}

func (b *Bridge) CreateInvitation(orgID, email, role string) (json.RawMessage, error) {
	return b.org(http.MethodPost, "/v1/orgs/"+url.PathEscape(orgID)+"/invitations",
		map[string]string{"email": email, "role": role})
}

func (b *Bridge) AcceptInvitation(token string) (json.RawMessage, error) {
	return b.org(http.MethodPost, "/v1/invitations/accept", map[string]string{"token": token})
}

func (b *Bridge) org(method, path string, body any) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	var out json.RawMessage
	if err := b.auth.Do(ctx, method, path, body, &out); err != nil {
		return nil, toError(err)
	}
	return out, nil
}

func (b *Bridge) refreshWorkspaces() {
	b.mu.Lock()
	open := make([]*syncsvc.Workspace, 0, len(b.workspaces))
	for _, w := range b.workspaces {
		open = append(open, w)
	}
	b.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	for _, w := range open {
		// Best effort: the agent exists already; a failed refresh heals on the next resync.
		_ = w.Refresh(ctx)
	}
}
```

Si `auth.Client.Do` serializa el body de otra forma (por ejemplo espera `[]byte`), adaptar las llamadas a su firma real sin cambiarla. El orden de las claves en los JSON esperados del test sigue el que produce `encoding/json`: los mapas salen ordenados por clave, y `input` se reenvía como mapa, así que ajustar el `want` del test si el orden difiere.

`desktop/internal/shell/bridgeshim.go`: sumar los 5 nombres a `Methods`.

- [ ] **Paso 4: correr Go**

Run: `cd desktop && go test ./...`
Expected: PASS

- [ ] **Paso 5: frontend: puerto, clientes y spec**

En `client/types.ts`, agregar los tipos y métodos del bloque Interfaces. En `bridgeClient.ts`, sumar a `BridgeApi` las firmas Go (`ListMembers(orgId: string): Promise<{ members: OrgMember[] }>`, etc.) e implementar desempaquetando: `listMembers` devuelve `.members`, `listAgents` `.agents`, `createAgent` `.agent`, `createInvitation` y `acceptInvitation` el objeto entero. `createAgent` hace `this.api.CreateAgent(orgId, JSON.stringify(input))`. En `httpClient.ts`, las mismas cinco con `this.request`, y en `createAgent`, después de crear, `this.handlers?.onResync()`.

En `shared/api.md`, sección "Local-first client contract", sumar al bloque `interface WorkspaceClient`:

```ts
  // org administration (REST; not ops, so agents refresh the snapshot)
  listMembers(orgId: string): Promise<{ user: User; role: OrgRole }[]>
  listAgents(orgId: string): Promise<Agent[]>
  createAgent(orgId: string, input: AgentInput): Promise<Agent>
  createInvitation(orgId: string, email: string, role: OrgRole): Promise<{ invitation: Invitation; token: string }>
  acceptInvitation(token: string): Promise<{ org: Org; role: OrgRole }>
```

y una línea: "After `createAgent` the client refetches the snapshot; in the desktop the bridge does it and emits `teamup:status` with `resync: true`."

- [ ] **Paso 6: tests de Team que fallan** (`frontend/src/views/Team.test.tsx`, mismo `vi.mock` y `bootWorkspace`)

```tsx
it('owners see the create-agent and invite forms; members do not', async () => {
  const { Team } = await import('./Team')
  const owner = await bootWorkspace({}, <Team />, { role: 'owner' })
  expect(screen.getByRole('button', { name: 'Create agent' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Create invitation' })).toBeTruthy()
  owner.unmount()
  await bootWorkspace({}, <Team />, { role: 'member' })
  expect(screen.queryByRole('button', { name: 'Create agent' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Create invitation' })).toBeNull()
})

it('creating an agent calls the client with the org id and the form values', async () => {
  const { Team } = await import('./Team')
  const { client } = await bootWorkspace({}, <Team />, { role: 'owner' })
  client.createAgent = vi.fn(async () => ({ id: 'agent-1' }) as never)
  fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Reviewer' } })
  fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'Claude' } })
  fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'Opus' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create agent' }))
  await waitFor(() =>
    expect(client.createAgent).toHaveBeenCalledWith('org-1', { name: 'Reviewer', initials: 'RE', provider: 'Claude', model: 'Opus' }),
  )
})

it('agents show no pause, stop or resume controls', async () => {
  const { Team } = await import('./Team')
  await bootWorkspace({ agents: [agent('agent-1')] }, <Team />, { role: 'owner', memberId: 'agent-1' })
  expect(screen.queryByRole('button', { name: /pause|stop|resume/i })).toBeNull()
  expect(screen.getByText('Agent runs arrive in phase 6.')).toBeTruthy()
})
```

Agregar `agent(id)` a `builders.ts` con la forma de `Agent` de `domain/types.ts` (`orgId: 'org-1'`, `provider: 'Claude'`, `model: 'Opus'`). Sumar a `FakeClient` los cinco métodos como `vi.fn` que devuelven `[]` o un objeto vacío.

- [ ] **Paso 7: implementar la UI**

En `store/workspace.tsx`:
- Exponer en el valor de dominio `orgRole` (el `viewer.orgRole` ya calculado) y `orgId` (`entities.org.id`).
- Exponer `reloadSnapshot()`: la función que hoy corre dentro de `onResync` (pide `client.snapshot`, actualiza `lastSeqRef` y `setEntities(fromSnapshot(fresh, viewer))`), sacada a un `useCallback` y reutilizada por `onResync`.
- Borrar la acción `agent-state`, su caso del reducer, `setOverride` para agentes y el tipo si queda sin uso.

En `views/Team.tsx`:
- Borrar los botones Pause/Resume y Stop. En su lugar, para agentes: `<p className="mute">Agent runs arrive in phase 6.</p>`.
- Si `orgRole` es `owner` o `admin`, al pie de la lista de agentes un form con inputs etiquetados `Agent name`, `Provider`, `Model` y botón `Create agent`. Las iniciales salen de las dos primeras letras del nombre en mayúsculas. Al enviar: `await client.createAgent(orgId, input)`; si falla, `toast` con el mensaje del `ApiError`. En la desktop la recarga llega por el resync del bridge; en `HttpClient` por `onResync`.
- Si `orgRole` es `owner` o `admin`, un form `Invite` con input `Email`, select `Role` (`member`, `admin`) y botón `Create invitation`; al crear, mostrar el `token` en un `<code>` con botón `Copy` (`navigator.clipboard.writeText`) y el texto `Share this token; it is shown only once.`
- La lista de personas sale de `workspace.members` como hoy (los usuarios del snapshot son los miembros de la org).

En `components/BootScreen.tsx`: cuando el error es `No workspace available`, además de Retry, un input `Invitation token` y botón `Join`, que llama `client.acceptInvitation(token)` y después el mismo `onRetry`. Si al reintentar sigue sin workspace, el mensaje pasa a: `You joined the organization, but you have no workspace access yet.` (hueco ya anotado en `docs/PENDIENTES.md` §3).

- [ ] **Paso 8: correr**

Run: `cd frontend && npx tsc -b && npm test -- --run` y `cd desktop && go test ./...`
Expected: PASS

- [ ] **Paso 9: check manual** (usuario): en Team, crear un agente y verlo en la lista y en el selector de agente del chat sin reiniciar; crear una invitación y ver el token.

- [ ] **Paso 10: commit**

```bash
git add shared/api.md frontend/src desktop/internal
git commit -m "feat: Team con miembros, agentes e invitaciones reales (fase 8.2)

- WorkspaceClient suma listMembers/listAgents/createAgent/createInvitation/acceptInvitation (api.md actualizado)
- el bridge recarga el snapshot tras crear un agente (resync)
- se quitan Pause/Stop/Resume, que no persistían

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 4: Chat entre compañeros (corte 8.3)

Reescrita el 2026-09-23: el chat es entre personas del workspace, no con un agente (los agentes serán CLIs en una terminal, en otra fase). El server ya acepta un `thread.create` de `kind: chat` sin agente y solo los participantes lo ven.

**Archivos:**
- Modificar: `frontend/src/store/workspace.tsx` (efecto de arranque que hoy llama `newChatTab()`, `newChatTab`, acciones de chat), `frontend/src/views/Chat.tsx`, `frontend/src/components/ChatTabs.tsx`, `frontend/src/components/Overlays.tsx` (comando `new-chat-tab` y prompt nuevo), `frontend/src/types.ts` (`PromptKind`)
- Crear: `frontend/src/store/chat.test.tsx`

**Interfaces:**
- Consume: `bootWorkspace`, `chats()`, `thread()`, `user()` (Tarea 1).
- Produce en `Action`:
  - `{ type: 'new-chat-tab' }`: ya no recibe `agentId`; abre el selector (`prompt: 'new-chat'`).
  - `{ type: 'create-chat'; participantIds: string[] }`: crea el thread.
  - `{ type: 'edit-message'; messageId: string; body: string }`
  - `{ type: 'set-chat-title'; sessionId: string; title: string }`
- Se borran las acciones `set-chat-model`, `set-chat-branch`, `set-chat-agent`, `attach-chat`, `detach-chat` y `ask-agent` si quedan sin uso, junto con sus casos en el reducer.
- `PromptKind` suma `'new-chat'`.

- [ ] **Paso 1: tests que fallan** (`frontend/src/store/chat.test.tsx`, con el bloque `vi.mock('../client', ...)` de la Tarea 1)

```tsx
it('booting a workspace with no chats creates no thread', async () => {
  const { client } = await bootWorkspace()
  expect(client.mutated.flat().filter((o) => o.op === 'thread.create')).toEqual([])
})

it('create-chat makes a private chat with the picked people and no agent', async () => {
  const { store, client } = await bootWorkspace({ users: [user('user-1'), user('user-2')] })
  await act(() => store.dispatch({ type: 'create-chat', participantIds: ['user-2'] }))
  const [op] = client.mutated.at(-1)!
  expect(op).toMatchObject({ op: 'thread.create', payload: { kind: 'chat', visibility: 'private', participantIds: ['user-2'] } })
  expect(op.payload).not.toHaveProperty('agentId')
  expect(op.payload).not.toHaveProperty('model')
})

it('create-chat with nobody picked sends nothing', async () => {
  const { store, client } = await bootWorkspace({ users: [user('user-1'), user('user-2')] })
  await act(() => store.dispatch({ type: 'create-chat', participantIds: [] }))
  expect(client.mutated.flat().filter((o) => o.op === 'thread.create')).toEqual([])
})

it('edit-message sends message.update with the trimmed body and ignores blanks', async () => {
  const { store, client } = await bootWorkspace()
  await act(() => store.dispatch({ type: 'edit-message', messageId: 'msg-1', body: '  new  ' }))
  await act(() => store.dispatch({ type: 'edit-message', messageId: 'msg-1', body: '  ' }))
  expect(client.mutated.flat().filter((o) => o.op === 'message.update').map((o) => [o.entityId, o.payload])).toEqual([['msg-1', { body: 'new' }]])
})

it('the chat view shows an empty state and a disabled New chat when nobody else is in the workspace', async () => {
  await bootWorkspace({}, async () => {
    const { Chat } = await import('../views/Chat')
    return <Chat />
  })
  expect(screen.getByText('No chats yet.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'New chat' })).toHaveProperty('disabled', true)
  expect(screen.getByText('Invite teammates in Team to start a chat.')).toBeTruthy()
})

it('a chat is titled with the other participants and shows no agent controls', async () => {
  await bootWorkspace(
    {
      users: [user('user-1'), user('user-2', 'Ana')],
      threads: [thread('chat-1', 'chat')],
      threadParticipants: [
        { threadId: 'chat-1', actorId: 'user-1', actorKind: 'user', role: 'owner' },
        { threadId: 'chat-1', actorId: 'user-2', actorKind: 'user', role: 'watcher' },
      ],
    },
    async () => {
      const { Chat } = await import('../views/Chat')
      return <Chat />
    },
  )
  expect(screen.getByDisplayValue('Ana')).toBeTruthy()
  expect(screen.queryByText(/Claude|Codex|Gemini|MCPs/)).toBeNull()
})
```

Si `ThreadParticipant` o la vista no coinciden exactamente con estas formas (por ejemplo, el título se muestra en un elemento que no es input), ajustar el test a la forma real y registrar la ruling. Este archivo reemplaza los tests de chat con agente del plan anterior.

- [ ] **Paso 2: correr y ver que falla**

Run: `cd frontend && npx vitest run src/store/chat.test.tsx`
Expected: FAIL (el arranque crea un thread; `create-chat` y `edit-message` no existen; la vista muestra controles de agente).

- [ ] **Paso 3: implementar el store**

En `workspace.tsx`:
- En el efecto de arranque, borrar la rama que llama `newChatTab()` cuando `visibleIds.length === 0`. Sin chats, `activeChatId` queda `null` y `splitChatIds` `[]`.
- `new-chat-tab`: `setUi((prev) => ({ ...prev, view: 'chat', prompt: 'new-chat' }))`, sin mutar.
- `create-chat`:

```ts
      case 'create-chat': {
        const participantIds = action.participantIds.filter((id) => id !== currentUserId)
        if (participantIds.length === 0) return
        const id = localId('thread')
        mutate([makeOp(author(), 'thread.create', id, { kind: 'chat', visibility: 'private', participantIds })])
        setUi((prev) => ({ ...prev, view: 'chat', prompt: null, activeChatId: id, splitChatIds: [id], focus: { type: 'chat' } }))
        return
      }
```

(ajustar los campos de `UiState` a los reales; si `activeChatId` no admite un id que todavía no está en `visibleIds`, dejar que el efecto de arranque lo seleccione cuando llegue el eco y registrar la ruling).
- `edit-message`: `const body = action.body.trim(); if (!body) return; mutate([makeOp(author(), 'message.update', action.messageId, { body })])`.
- `set-chat-title`: `mutate([makeOp(author(), 'thread.update', action.sessionId, { title: action.title.trim() || null })])`.
- Borrar `set-chat-model`, `set-chat-branch`, `set-chat-agent`, `attach-chat`, `detach-chat` y lo que quede sin uso (`resolveAgentId`, `CHAT_MODELS` si nadie lo importa). Correr `npx tsc -b` y seguir los errores hasta dejarlo limpio.
- El título por defecto de un chat se calcula en el selector de chats (`selectors.ts`): si `thread.title` es null, los nombres de los otros participantes unidos con `, `.

- [ ] **Paso 4: implementar la UI**

- `Overlays.tsx`: prompt `new-chat` con la lista de personas del workspace excepto el viewer (checkboxes), y el botón `Start chat`, que despacha `create-chat` con los elegidos. El comando de la paleta `new-chat-tab` sigue abriendo este prompt.
- `Chat.tsx`: sin chat activo, `No chats yet.` y el botón `New chat`, deshabilitado cuando no hay otras personas, con el texto `Invite teammates in Team to start a chat.`. Con chat: el título es un input editable (onBlur → `set-chat-title`); se borran los menús de modelo, rama, agente y MCPs; cada mensaje propio tiene `Edit` → textarea con `Save`/`Cancel` → `edit-message`.
- `ChatTabs.tsx`: el botón de nuevo chat despacha `new-chat-tab` sin `agentId` y queda deshabilitado en el mismo caso que el de la vista.

- [ ] **Paso 5: correr**

Run: `cd frontend && npx tsc -b && npm test -- --run`
Expected: PASS

- [ ] **Paso 6: check manual** (usuario)

Con una segunda cuenta en el workspace (invitación de 8.2 + `go run ./cmd/seed -owner` no alcanza; ver `docs/PENDIENTES.md` §3 sobre acceso al workspace), crear un chat con ella, mandar y editar un mensaje, reiniciar y ver todo igual. Sin segunda cuenta: abrir la app no crea ningún chat (`select count(*) from threads where kind = 'chat'` no sube) y `New chat` aparece deshabilitado con el aviso.

- [ ] **Paso 7: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): chat entre compañeros de equipo (fase 8.3)

- el chat nuevo elige personas del workspace; thread privado sin agente
- no se crean chats al arrancar; estados vacíos y New chat deshabilitado si no hay compañeros
- edición de mensajes y del título; se quitan los controles de agente/modelo/rama/MCP

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 5: Overview y Activity (corte 8.4)

**Archivos:**
- Modificar: `frontend/src/views/Overview.tsx`, `frontend/src/views/Activity.tsx`, `frontend/src/store/selectors.ts` (`buildMembers`, si inventa estado)
- Crear: `frontend/src/views/empty.test.tsx`

**Interfaces:**
- Consume: `bootWorkspace`, `serverOp` (Tarea 1).

- [ ] **Paso 1: tests que fallan** (`frontend/src/views/empty.test.tsx`)

```tsx
it('Activity shows an empty state with no events', async () => {
  const { Activity } = await import('./Activity')
  await bootWorkspace({}, <Activity />)
  expect(screen.getByText('No activity yet.')).toBeTruthy()
})

it('Activity shows events derived from live ops', async () => {
  const { Activity } = await import('./Activity')
  const { client } = await bootWorkspace({}, <Activity />)
  await act(() => client.echo([serverOp('task.create', 'task-1', { title: 'Ship' }, 1)]))
  expect(screen.getByText(/created “Ship”/)).toBeTruthy()
})

it('Overview shows the workspace name and empty states, and no invented presence', async () => {
  const { Overview } = await import('./Overview')
  await bootWorkspace({}, <Overview />)
  expect(screen.getByRole('heading', { name: 'Workspace' })).toBeTruthy()
  expect(screen.queryByText(/working|online/i)).toBeNull()
})
```

- [ ] **Paso 2: correr y ver que falla**

Run: `cd frontend && npx vitest run src/views/empty.test.tsx`
Expected: FAIL en los textos de estado vacío que todavía no existen.

- [ ] **Paso 3: implementar**

- `Activity.tsx`: si la lista de eventos está vacía, `<div className="empty">No activity yet.</div>`.
- `Overview.tsx`: cada sección que hoy lista tareas, eventos o miembros muestra su estado vacío (`No tasks yet.`, `No activity yet.`) cuando no hay datos. Leer el archivo y aplicar el mismo patrón a cada sección.
- `selectors.ts` `buildMembers`: el estado y la actividad de cada miembro salen solo de `presence` real. Si falta presencia, el estado es `offline` y `activity` es `''`. Borrar cualquier valor por defecto que describa trabajo (`working`, textos de actividad) sin presencia detrás.

- [ ] **Paso 4: correr**

Run: `cd frontend && npx tsc -b && npm test -- --run`
Expected: PASS

- [ ] **Paso 5: check manual** (usuario): las acciones hechas en 8.1 a 8.3 aparecen en Activity y en Overview; con otra instancia abierta llegan en vivo.

- [ ] **Paso 6: commit**

```bash
git add frontend/src
git commit -m "feat(frontend): Overview y Activity con datos reales y estados vacíos (fase 8.4)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 6: Limpieza y roadmap (corte 8.5)

**Archivos:**
- Modificar: `frontend/src/store/workspace.tsx` (`CHAT_MODELS`), cualquier archivo que devuelva el grep del Paso 1, `docs/ROADMAP.md`, `docs/PENDIENTES.md`

- [ ] **Paso 1: buscar restos**

Run: `cd frontend && grep -rn -i "prototype\|fixture\|mock\|demo\|lorem" src --include='*.ts' --include='*.tsx' | grep -v '\.test\.' | grep -v 'src/test/'`
Expected: lista de restos. Los comentarios que explican historia (por ejemplo "the prototype cloned the entire...") se reescriben sin la palabra si ya no aportan; los textos visibles al usuario se borran o se reescriben.

- [ ] **Paso 2: `CHAT_MODELS` como lista del producto** (solo si la Tarea 4 no lo borró por quedar sin uso; si lo borró, este paso no aplica y se anota en el ledger)

Mover `CHAT_MODELS` de `store/workspace.tsx` a `frontend/src/lib/models.ts`:

```ts
/** Models a chat can be configured with. Product list, not data; phase 6 wires them to runs. */
export const CHAT_MODELS = ['Claude Sonnet', 'Claude Opus', 'Codex', 'Gemini 2.5 Pro'] as const
```

y actualizar los imports (`workspace.tsx`, `Chat.tsx`).

- [ ] **Paso 3: roadmap y pendientes**

En `docs/ROADMAP.md`:
- Fecha de "Estado actual" a la del commit.
- Fila 0: dejar de decir que usa `MockClient`: "Hecha; el mock se eliminó en fase 8".
- Fila 3: "3a hecha y mergeada; 3b (Git) pendiente".
- Fila nueva: `| 8 | Componentes de punta a punta (Tasks, Team, Chat, Overview, Activity) | ✅ Hecha | fase-8-componentes, ver docs/superpowers/specs/2026-09-23-componentes-e2e-design.md |`.
- En "Orden recomendado", el punto 1 deja de decir "hoy `MockClient`".

En `docs/PENDIENTES.md` §2, el ítem "Integraciones del seed" pasa a resuelto: el seed ya no crea integraciones.

- [ ] **Paso 4: verificación completa**

Run:
```bash
cd server && set -a && source ../.env && set +a && go test ./...
cd ../desktop && go test ./...
cd ../frontend && npx tsc -b && npm test -- --run
```
Expected: todo PASS (con `TEAMUP_TEST_DB_URL` los tests de Postgres corren).

- [ ] **Paso 5: commit**

```bash
git add frontend/src docs
git commit -m "chore: limpiar restos del prototipo y actualizar el roadmap (fase 8.5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

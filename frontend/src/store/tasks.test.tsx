import { act, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { item, task } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

describe('task actions', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('create-task sends only the typed title, trimmed, with status backlog', async () => {
    const { store, client } = await bootWorkspace()
    client.mutated = []
    await act(() => store.dispatch({ type: 'create-task', title: '  Ship it  ' }))
    const [op] = client.mutated.at(-1)!
    expect(op).toMatchObject({ op: 'task.create', payload: { title: 'Ship it', status: 'backlog' } })
    expect(op.payload).not.toHaveProperty('description')
    expect(op.payload).not.toHaveProperty('assigneeIds')
  })

  it('create-task and update-task ignore an empty or blank title', async () => {
    const { store, client } = await bootWorkspace({ tasks: [task('task-1')] })
    client.mutated = []
    await act(() => store.dispatch({ type: 'create-task', title: '   ' }))
    await act(() => store.dispatch({ type: 'update-task', taskId: 'task-1', patch: { title: ' ' } }))
    expect(client.mutated).toEqual([])
  })

  it('update-task sends only the edited fields', async () => {
    const { store, client } = await bootWorkspace({ tasks: [task('task-1')] })
    client.mutated = []
    await act(() => store.dispatch({ type: 'update-task', taskId: 'task-1', patch: { description: 'Why', branch: null } }))
    expect(client.mutated.at(-1)![0]).toMatchObject({ op: 'task.update', entityId: 'task-1', payload: { description: 'Why', branch: null } })
  })

  it('checklist actions map to checklist ops with positions', async () => {
    const { store, client } = await bootWorkspace({
      tasks: [task('task-1')],
      checklistItems: [item('item-1', 'task-1', 0), item('item-2', 'task-1', 1)],
    })
    client.mutated = []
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

  it('a checklist move shows the new order once the server echoes it', async () => {
    const ctx = await bootWorkspace({
      tasks: [task('task-1')],
      checklistItems: [item('item-1', 'task-1', 0), item('item-2', 'task-1', 1), item('item-3', 'task-1', 2)],
    })
    const { client } = ctx
    // `ctx.store` is a getter over the latest render; destructuring it would freeze the first one.
    const order = () => ctx.store.workspace.tasks[0].checklist.map((c) => c.id)
    await act(() => ctx.store.dispatch({ type: 'move-checklist-item', taskId: 'task-1', itemId: 'item-3', toIndex: 0 }))
    await act(async () => client.echo(client.mutated.at(-1)!))
    expect(order()).toEqual(['item-3', 'item-1', 'item-2'])
    // The next move starts from the order on screen, not from the snapshot's.
    await act(() => ctx.store.dispatch({ type: 'move-checklist-item', taskId: 'task-1', itemId: 'item-2', toIndex: 0 }))
    await act(async () => client.echo(client.mutated.at(-1)!))
    expect(order()).toEqual(['item-2', 'item-3', 'item-1'])
  })

  it('unassign sends task.unassign', async () => {
    const { store, client } = await bootWorkspace({ tasks: [task('task-1')] })
    client.mutated = []
    await act(() => store.dispatch({ type: 'unassign', taskId: 'task-1', memberId: 'user-1' }))
    expect(client.mutated.at(-1)![0]).toMatchObject({ op: 'task.unassign', entityId: 'task-1', payload: { actorId: 'user-1' } })
  })

  it('Tasks shows an empty state when there are no tasks', async () => {
    await bootWorkspace({}, async () => {
      const { Tasks } = await import('../views/Tasks')
      return <Tasks />
    })
    expect(screen.getByText('No tasks yet.')).toBeTruthy()
  })

  it('TaskDetail lists checklist items with their text, done or not', async () => {
    const { store } = await bootWorkspace(
      { tasks: [task('task-1')], checklistItems: [{ ...item('item-1', 'task-1', 0, 'first'), done: true }, item('item-2', 'task-1', 1, 'second')] },
      async () => {
        const { Tasks } = await import('../views/Tasks')
        return <Tasks />
      },
    )
    await act(() => store.dispatch({ type: 'open-task', id: 'task-1' }))
    expect((screen.getByDisplayValue('first') as HTMLInputElement).closest('li')?.querySelector('input[type=checkbox]')).toHaveProperty('checked', true)
    expect(screen.getByDisplayValue('second')).toBeTruthy()
  })
})

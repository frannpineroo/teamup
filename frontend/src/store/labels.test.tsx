import { act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { at, task } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const backend = { id: 'l1', workspaceId: 'ws-1', name: 'Backend', color: 'blue' as const, createdBy: 'user-1', createdAt: at }

describe('label actions (R2)', () => {
  it('add-label with an existing name in other casing reuses the label', async () => {
    const ctx = await bootWorkspace({ tasks: [task('t1')], labels: [backend] })
    ctx.client.mutated = []
    await act(async () => ctx.store.dispatch({ type: 'add-label', taskId: 't1', name: '  backend ' }))
    const ops = ctx.client.mutated.flat()
    expect(ops.map((o) => o.op)).toEqual(['task.label.add'])
    expect(ops[0].payload).toEqual({ labelId: 'l1' })
    await act(async () => ctx.client.echo(ops))
    expect(ctx.store.index.tasksById.get('t1')!.labelIds).toEqual(['l1'])
  })

  it('add-label with a new name creates it with the next color, then adds it', async () => {
    const ctx = await bootWorkspace({ tasks: [task('t1')], labels: [backend] })
    ctx.client.mutated = []
    await act(async () => ctx.store.dispatch({ type: 'add-label', taskId: 't1', name: 'QA' }))
    const [create, add] = ctx.client.mutated.flat()
    expect(create.op).toBe('label.create')
    expect(create.payload).toEqual({ name: 'QA', color: 'red' })
    expect(add).toMatchObject({ op: 'task.label.add', entityId: 't1', payload: { labelId: create.entityId } })
    await act(async () => ctx.client.echo([create, add]))
    expect(ctx.store.workspace.labels.map((l) => l.name)).toEqual(['Backend', 'QA'])
  })

  it('create-task sends label.create for new names before task.create with labelIds', async () => {
    const ctx = await bootWorkspace({ labels: [backend] })
    ctx.client.mutated = []
    await act(async () =>
      ctx.store.dispatch({ type: 'create-task', title: 'Login', priority: 'urgent', dueDate: '2026-07-02', labels: ['backend', 'Docs'] }),
    )
    const ops = ctx.client.mutated.flat()
    expect(ops.map((o) => o.op)).toEqual(['label.create', 'task.create'])
    expect(ops[1].payload).toMatchObject({ title: 'Login', priority: 'urgent', dueDate: '2026-07-02', labelIds: ['l1', ops[0].entityId] })
  })

  it('set-due null sends an empty dueDate; set-priority sends the priority', async () => {
    const ctx = await bootWorkspace({ tasks: [task('t1', { dueDate: '2026-07-02' })] })
    ctx.client.mutated = []
    await act(async () => ctx.store.dispatch({ type: 'set-due', taskId: 't1', dueDate: null }))
    await act(async () => ctx.store.dispatch({ type: 'set-priority', taskId: 't1', priority: 'high' }))
    expect(ctx.client.mutated.flat().map((o) => o.payload)).toEqual([{ dueDate: '' }, { priority: 'high' }])
  })

  it('a blank name does nothing', async () => {
    const ctx = await bootWorkspace({ tasks: [task('t1')] })
    ctx.client.mutated = []
    await act(async () => ctx.store.dispatch({ type: 'add-label', taskId: 't1', name: '   ' }))
    await act(async () => ctx.store.dispatch({ type: 'create-label', name: '' }))
    expect(ctx.client.mutated.flat()).toEqual([])
  })

  it('a new name used twice before the echo creates the label once', async () => {
    const ctx = await bootWorkspace({ tasks: [task('t1'), task('t2', { seq: 2 })] })
    ctx.client.mutated = []
    await act(async () => ctx.store.dispatch({ type: 'add-label', taskId: 't1', name: 'QA' }))
    await act(async () => ctx.store.dispatch({ type: 'create-task', title: 'Other', labels: ['qa'] }))
    await act(async () => ctx.store.dispatch({ type: 'add-label', taskId: 't2', name: 'QA' }))
    const ops = ctx.client.mutated.flat()
    const creates = ops.filter((o) => o.op === 'label.create')
    expect(creates).toHaveLength(1)
    const id = creates[0].entityId
    expect(ops.filter((o) => o.op === 'task.label.add').map((o) => o.payload)).toEqual([{ labelId: id }, { labelId: id }])
    expect(ops.find((o) => o.op === 'task.create')!.payload).toMatchObject({ labelIds: [id] })
  })
})

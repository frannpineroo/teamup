import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { agent, user } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

async function openCreateTask() {
  const overlays = async () => {
    const { Overlays } = await import('./Overlays')
    return <Overlays />
  }
  const ctx = await bootWorkspace({ users: [user('user-1', 'Fran'), user('user-2', 'Ana')], agents: [agent('agent-1', 'Bot')] }, overlays)
  await act(async () => ctx.store.dispatch({ type: 'set-prompt', prompt: 'create-task' }))
  ctx.client.mutated = []
  return ctx
}

const ops = (ctx: Awaited<ReturnType<typeof openCreateTask>>) => ctx.client.mutated.flat()

describe('Create task', () => {
  it('creates a task with description, status, assignees and checklist', async () => {
    const ctx = await openCreateTask()
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: '  Login  ' } })
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'OAuth flow' } })
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'in_progress' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ana' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bot' }))
    const item = screen.getByLabelText('New checklist item')
    fireEvent.change(item, { target: { value: 'Tests' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
    fireEvent.change(item, { target: { value: 'Docs' } })
    fireEvent.keyDown(item, { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tests' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    const create = ops(ctx).find((o) => o.op === 'task.create')!
    expect(create.payload).toEqual({ title: 'Login', description: 'OAuth flow', status: 'in_progress', assigneeIds: ['user-2', 'agent-1'] })
    const items = ops(ctx).filter((o) => o.op === 'checklist.add')
    expect(items.map((o) => o.payload)).toEqual([{ taskId: create.entityId, text: 'Docs', position: 0 }])
    expect(ctx.store.taskId).toBe(create.entityId)
    expect(screen.queryByRole('dialog', { name: 'Create task' })).toBeNull()
  })

  it('starts in Backlog and sends only what was filled in', async () => {
    const ctx = await openCreateTask()
    expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('backlog')
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Ship' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(ops(ctx).map((o) => [o.op, o.payload])).toEqual([['task.create', { title: 'Ship', status: 'backlog' }]])
  })

  it('does nothing without a title, and Escape closes without creating', async () => {
    const ctx = await openCreateTask()
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'draft' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.getByRole('dialog', { name: 'Create task' })).toBeTruthy()
    fireEvent.keyDown(screen.getByLabelText('Description'), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Create task' })).toBeNull()
    expect(ops(ctx)).toEqual([])
  })

  it('keeps a checklist item typed but not added yet', async () => {
    const ctx = await openCreateTask()
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Ship' } })
    fireEvent.change(screen.getByLabelText('New checklist item'), { target: { value: 'Tests' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    const items = ops(ctx).filter((o) => o.op === 'checklist.add')
    expect(items.map((o) => o.payload)).toEqual([{ taskId: expect.any(String), text: 'Tests', position: 0 }])
  })
})

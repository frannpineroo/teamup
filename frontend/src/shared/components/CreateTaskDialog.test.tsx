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

// Opens a field's menu and picks an option; multi-select menus stay open.
function pick(field: string, option: RegExp | string, role = 'menuitemradio') {
  if (!screen.queryByRole('menu', { name: field })) fireEvent.click(screen.getByRole('button', { name: field }))
  fireEvent.click(screen.getByRole(role, { name: option }))
}

const ops = (ctx: Awaited<ReturnType<typeof openCreateTask>>) => ctx.client.mutated.flat()

describe('Create task', () => {
  it('creates a task with description, status, assignees and checklist', async () => {
    const ctx = await openCreateTask()
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: '  Login  ' } })
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'OAuth flow' } })
    pick('Status', 'In progress')
    pick('Assignees', /^Ana/, 'menuitemcheckbox')
    pick('Assignees', /^Bot/, 'menuitemcheckbox')
    expect(screen.getByRole('button', { name: 'Assignees' }).textContent).toBe('Ana, Bot')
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
    expect(screen.getByRole('button', { name: 'Status' }).textContent).toBe('Backlog')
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

  it('sends priority, due date and labels (new ones created first)', async () => {
    const ctx = await openCreateTask()
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Login' } })
    pick('Priority', 'Urgent')
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: '2026-07-02' } })
    const search = screen.getByLabelText('Search labels')
    fireEvent.change(search, { target: { value: 'Docs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create “Docs”' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    const all = ops(ctx)
    expect(all.map((o) => o.op)).toEqual(['label.create', 'task.create'])
    expect(all[1].payload).toMatchObject({ priority: 'urgent', dueDate: '2026-07-02', labelIds: [all[0].entityId] })
  })

  it('opens with the status it was asked for', async () => {
    const ctx = await openCreateTask()
    await act(async () => ctx.store.dispatch({ type: 'set-prompt', prompt: null }))
    await act(async () => ctx.store.dispatch({ type: 'set-prompt', prompt: 'create-task', status: 'review' }))
    expect(screen.getByRole('button', { name: 'Status' }).textContent).toBe('Review')
  })
})

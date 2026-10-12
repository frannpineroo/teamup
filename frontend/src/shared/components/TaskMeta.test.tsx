import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { at, task } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const backend = { id: 'l1', workspaceId: 'ws-1', name: 'Backend', color: 'blue' as const, createdBy: 'user-1', createdAt: at }

async function openDetail() {
  const ctx = await bootWorkspace({ tasks: [task('t1', { title: 'Login', dueDate: '2000-01-01' })], labels: [backend] }, async () => {
    const { Tasks } = await import('../../views/Tasks')
    return <Tasks />
  })
  await act(async () => ctx.store.dispatch({ type: 'open-task', id: 't1' }))
  ctx.client.mutated = []
  return ctx
}

describe('TaskDetail meta (R2)', () => {
  it('sets the priority from the menu', async () => {
    const ctx = await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Priority' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'High' }))
    expect(ctx.client.mutated.flat()[0].payload).toEqual({ priority: 'high' })
  })

  it('shows an overdue date in danger and clears it', async () => {
    const ctx = await openDetail()
    const due = screen.getByLabelText('Due date') as HTMLInputElement
    expect(due.value).toBe('2000-01-01')
    expect(due.closest('.pill')!.className).toContain('overdue')
    fireEvent.click(screen.getByRole('button', { name: 'Clear due date' }))
    expect(ctx.client.mutated.flat()[0].payload).toEqual({ dueDate: '' })
  })

  it('adds and removes labels', async () => {
    const ctx = await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Add label' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Backend' }))
    expect(ctx.client.mutated.flat().map((o) => o.op)).toEqual(['task.label.add'])
    await act(async () => ctx.client.echo(ctx.client.mutated.flat()))
    const chips = screen.getByRole('list', { name: 'Labels' })
    fireEvent.click(within(chips).getByRole('button', { name: 'Remove label Backend' }))
    expect(ctx.client.mutated.flat().map((o) => o.op)).toEqual(['task.label.add', 'task.label.remove'])
  })

  it('typing a year digit by digit sends only the finished date', async () => {
    const ctx = await openDetail()
    const due = screen.getByLabelText('Due date')
    for (const v of ['0002-07-02', '0020-07-02', '0202-07-02']) fireEvent.change(due, { target: { value: v } })
    expect(ctx.client.mutated.flat()).toEqual([])
    expect((due as HTMLInputElement).value).toBe('0202-07-02')
    fireEvent.change(due, { target: { value: '2026-07-02' } })
    expect(ctx.client.mutated.flat().map((o) => o.payload)).toEqual([{ dueDate: '2026-07-02' }])
  })
})

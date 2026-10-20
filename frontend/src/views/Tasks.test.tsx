import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { at, serverOp, task } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const label = (id: string, name: string) => ({ id, workspaceId: 'ws-1', name, color: 'blue' as const, createdBy: 'user-1', createdAt: at })

async function bootTasks(overrides: Parameters<typeof bootWorkspace>[0]) {
  return bootWorkspace(overrides, async () => {
    const { Tasks } = await import('./Tasks')
    return <Tasks />
  })
}

const rows = () => screen.queryAllByRole('button', { name: /^#\d+ / }).map((b) => b.getAttribute('aria-label'))

describe('Tasks list (R2)', () => {
  beforeEach(() => localStorage.clear())

  it('filters by label and assignee, and sorts by priority', async () => {
    await bootTasks({
      tasks: [task('t1', { seq: 1, title: 'Login', priority: 'low' }), task('t2', { seq: 2, title: 'Docs', priority: 'urgent' })],
      labels: [label('l1', 'Backend')],
      taskLabels: [{ taskId: 't1', labelId: 'l1' }],
      taskAssignees: [{ taskId: 't2', actorId: 'user-1', actorKind: 'user' }],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Sort' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Priority' }))
    expect(rows()).toEqual(['#2 Docs', '#1 Login'])
    fireEvent.click(screen.getByRole('button', { name: 'Label' }))
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Backend' }))
    expect(rows()).toEqual(['#1 Login'])
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Backend' }))
    fireEvent.click(screen.getByRole('button', { name: 'Assignee' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Me' }))
    expect(rows()).toEqual(['#2 Docs'])
  })

  it('a filter with no match offers Clear filters', async () => {
    await bootTasks({ tasks: [task('t1', { title: 'Login' })] })
    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value: 'zzz' } })
    expect(screen.getByText(/No tasks match these filters\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(rows()).toEqual(['#1 Login'])
  })

  it('deleting the only filtered label shows every task again', async () => {
    const ctx = await bootTasks({
      tasks: [task('t1', { seq: 1, title: 'Login' }), task('t2', { seq: 2, title: 'Docs' })],
      labels: [label('l1', 'Backend')],
      taskLabels: [{ taskId: 't1', labelId: 'l1' }],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Label' }))
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Backend' }))
    expect(rows()).toEqual(['#1 Login'])
    await act(async () => ctx.client.echo([serverOp('label.delete', 'l1', {}, 9, 'user-2')]))
    expect(rows().sort()).toEqual(['#1 Login', '#2 Docs'])
  })

  it('a row shows labels, overdue date and checklist', async () => {
    await bootTasks({
      tasks: [task('t1', { title: 'Login', dueDate: '2000-01-01', priority: 'high' })],
      labels: [label('l1', 'Backend')],
      taskLabels: [{ taskId: 't1', labelId: 'l1' }],
      checklistItems: [
        { id: 'c1', taskId: 't1', text: 'a', done: true, position: 0 },
        { id: 'c2', taskId: 't1', text: 'b', done: false, position: 1 },
      ],
    })
    const row = screen.getByRole('button', { name: '#1 Login' })
    expect(within(row).getByText('Backend')).toBeTruthy()
    expect(within(row).getByText('Jan 1').className).toContain('overdue')
    expect(within(row).getByText('1/2')).toBeTruthy()
    expect(within(row).getByRole('img', { name: 'High priority' })).toBeTruthy()
  })
})

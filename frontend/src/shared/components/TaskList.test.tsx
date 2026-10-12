import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { at, task } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

async function bootTree() {
  return bootWorkspace(
    {
      tasks: [
        task('t1', { seq: 1, title: 'Login', status: 'in_progress', priority: 'urgent', dueDate: '2000-01-01' }),
        task('t2', { seq: 2, title: 'Docs', status: 'completed' }),
        task('t3', { seq: 3, title: 'Deploy', status: 'in_progress' }),
      ],
      labels: [{ id: 'l1', workspaceId: 'ws-1', name: 'Backend', color: 'blue', createdBy: 'user-1', createdAt: at }],
      taskLabels: [{ taskId: 't1', labelId: 'l1' }],
      checklistItems: [{ id: 'c1', taskId: 't3', text: 'a', done: true, position: 0 }],
    },
    async () => {
      const { TaskList } = await import('./TaskList')
      return <TaskList />
    },
  )
}

const group = (name: RegExp) => screen.getByRole('region', { name })

describe('Task tree (R2)', () => {
  beforeEach(() => localStorage.clear())

  it('groups by status with counts; Completed starts closed', async () => {
    await bootTree()
    expect(within(group(/^In progress · 2/)).getByRole('button', { name: /#1 Login/ })).toBeTruthy()
    const completed = group(/^Completed · 1/)
    expect(within(completed).queryByRole('button', { name: /#2 Docs/ })).toBeNull()
    fireEvent.click(within(completed).getByRole('button', { name: /^Completed/ }))
    expect(within(group(/^Completed/)).getByRole('button', { name: /#2 Docs/ })).toBeTruthy()
  })

  it('a row shows priority and the overdue date, or the checklist when it has no date', async () => {
    await bootTree()
    const login = screen.getByRole('button', { name: /#1 Login/ })
    expect(within(login).getByRole('img', { name: 'Urgent priority' })).toBeTruthy()
    expect(within(login).getByText('Jan 1').className).toContain('overdue')
    expect(within(screen.getByRole('button', { name: /#3 Deploy/ })).getByText('1/1')).toBeTruthy()
  })

  it('+ on a group opens Create task with that status', async () => {
    const ctx = await bootTree()
    fireEvent.click(screen.getByRole('button', { name: 'New task in In progress' }))
    expect(ctx.store.prompt).toBe('create-task')
    expect(ctx.store.newTaskStatus).toBe('in_progress')
  })

  it('follows Search, Label and Assignee but not Status', async () => {
    const ctx = await bootTree()
    await act(async () => ctx.store.dispatch({ type: 'set-task-query', patch: { labelIds: ['l1'], status: 'completed' } }))
    expect(screen.getByRole('button', { name: /#1 Login/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /#3 Deploy/ })).toBeNull()
    await act(async () => ctx.store.dispatch({ type: 'set-task-query', patch: { labelIds: [], search: 'deploy' } }))
    expect(screen.getByRole('button', { name: /#3 Deploy/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /#1 Login/ })).toBeNull()
  })

  it('click opens the task and marks the row', async () => {
    const ctx = await bootTree()
    fireEvent.click(screen.getByRole('button', { name: /#3 Deploy/ }))
    expect(ctx.store.taskId).toBe('t3')
    expect(screen.getByRole('button', { name: /#3 Deploy/ }).className).toContain('on')
  })
})

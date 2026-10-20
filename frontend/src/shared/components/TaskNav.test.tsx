import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { at, task, thread, user } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
const view = async () => { const { TaskNav } = await import('./TaskNav'); return <TaskNav /> }
beforeEach(() => localStorage.clear())

describe('TaskNav', () => {
  it('counts all tasks, applies saved filters and filters by label', async () => {
    const ctx = await bootWorkspace({
      tasks: [task('t1'), task('t2')],
      taskAssignees: [{ taskId: 't1', actorId: 'user-1', actorKind: 'user' }],
      labels: [{ id: 'l1', workspaceId: 'ws-1', name: 'Backend', color: 'blue', createdBy: 'user-1', createdAt: at }],
      taskLabels: [{ taskId: 't1', labelId: 'l1' }],
    }, view)
    expect(within(screen.getByRole('button', { name: 'All tasks' })).getByText('2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Assigned to me' }))
    expect(ctx.store.taskQuery.assignee).toBe('me')
    expect(screen.getByRole('button', { name: 'Assigned to me' }).getAttribute('aria-current')).toBe('page')
    fireEvent.click(screen.getByRole('button', { name: 'Backend' }))
    expect(ctx.store.taskQuery.labelIds).toEqual(['l1'])
    expect(within(screen.getByRole('button', { name: 'All tasks' })).getByText('2')).toBeTruthy()
  })
  it('shows valid recent tasks newest first, with unread dots', async () => {
    localStorage.setItem('teamup.recentTasks.ws-1', JSON.stringify(['deleted', 'foreign']))
    const ctx = await bootWorkspace({ tasks: [task('t1'), task('t2')], users: [user('user-1'), user('user-2')],
      threads: [{ ...thread('thread-task-t1', 'task'), visibility: 'team', subjectId: 't1' }],
      messages: [{ id: 'm1', threadId: 'thread-task-t1', authorId: 'user-2', authorKind: 'user', body: 'hello', createdAt: at, editedAt: null }],
    }, view)
    expect(screen.queryByRole('button', { name: /deleted|foreign/ })).toBeNull()
    act(() => ctx.store.openTask('t1'))
    act(() => ctx.store.openTask('t2'))
    const recent = within(screen.getByRole('region', { name: 'Recent' }))
    expect(recent.getAllByRole('button').slice(1).map(button => button.textContent)).toEqual(['t2', 't1'])
    expect(recent.getByLabelText('unread')).toBeTruthy()
    expect(ctx.store.unread.total.count).toBe(0)
  })
})

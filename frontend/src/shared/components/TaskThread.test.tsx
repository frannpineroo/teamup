import { act, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { at, task, thread, user } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
const view = async () => {
  const { TaskThread } = await import('./TaskThread')
  const { useDomain } = await import('../../store/workspace')
  function Conversation() { return <TaskThread task={useDomain().workspace.tasks[0]} /> }
  return <Conversation />
}
it('does not mark a missing task thread as read', async () => {
  const ctx = await bootWorkspace({ tasks: [task('t1')] }, view)
  expect(ctx.client.mutated.flat().filter(op => op.op === 'thread.read')).toHaveLength(0)
})
it('marks unread messages once, including across renders', async () => {
  const ctx = await bootWorkspace({ tasks: [task('t1')], users: [user('user-1'), user('user-2')],
    threads: [{ ...thread('thread-task-t1', 'task'), visibility: 'team', subjectId: 't1' }],
    messages: [{ id: 'm1', threadId: 'thread-task-t1', authorId: 'user-2', authorKind: 'user', body: 'hello', createdAt: at, editedAt: null }],
  }, view)
  await waitFor(() => expect(ctx.client.mutated.flat().filter(op => op.op === 'thread.read')).toHaveLength(1))
  act(() => ctx.store.openTask('t1'))
  expect(ctx.client.mutated.flat().filter(op => op.op === 'thread.read')).toHaveLength(1)
})

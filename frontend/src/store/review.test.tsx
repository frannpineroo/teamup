import { act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { pullRequest, task, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const A = 'a'.repeat(40)
const sent = (client: { mutated: { op: string; id: string; entityId: string; payload: unknown }[][] }) => client.mutated.at(-1)!

describe('review actions', () => {
  it('the first task message creates the task thread in the same batch', async () => {
    const ctx = await bootWorkspace({ tasks: [task('t1')] })
    const { client } = ctx
    await act(() => ctx.store.dispatch({ type: 'send-task-message', taskId: 't1', body: ' hi ' }))
    expect(sent(client).map((o) => [o.op, o.entityId])).toEqual([['thread.create', 'thread-task-t1'], ['message.create', expect.any(String)]])
    expect(sent(client)[0].payload).toEqual({ kind: 'task', subjectId: 't1', visibility: 'team' })
    expect(sent(client)[1].payload).toEqual({ threadId: 'thread-task-t1', body: 'hi' })
    await act(async () => client.echo(client.mutated.at(-1)!))
    await act(() => ctx.store.dispatch({ type: 'send-task-message', taskId: 't1', body: 'again' }))
    expect(sent(client).map((o) => o.op)).toEqual(['message.create'])
  })

  it('create-pr opens the PR and moves the task to review', async () => {
    const ctx = await bootWorkspace({ tasks: [task('t1', { branch: 'feat' })] })
    const { client } = ctx
    await act(() => ctx.store.dispatch({ type: 'create-pr', taskId: 't1', title: 'Login', branch: 'feat', base: 'main', headSha: A, draft: false }))
    expect(sent(client).map((o) => o.op)).toEqual(['pr.create', 'task.update'])
    expect(sent(client)[1].payload).toEqual({ status: 'review' })
    await act(async () => client.echo(client.mutated.at(-1)!))
    expect(ctx.store.workspace.pullRequests[0]).toMatchObject({ number: 1, title: 'Login', state: 'open' })
  })

  it('decide-review sends the decision and its message; changes need a note', async () => {
    const ctx = await bootWorkspace({
      users: [user('user-1'), user('user-2')],
      tasks: [task('t1')],
      pullRequests: [pullRequest('pr-1', { taskId: 't1', authorId: 'user-2' })],
    })
    const { client } = ctx
    const before = client.mutated.length
    await act(() => ctx.store.dispatch({ type: 'decide-review', prId: 'pr-1', decision: 'rejected', commitSha: A, note: '  ' }))
    expect(client.mutated.length).toBe(before)
    await act(() => ctx.store.dispatch({ type: 'decide-review', prId: 'pr-1', decision: 'rejected', commitSha: A, note: 'fix it' }))
    expect(sent(client).map((o) => o.op)).toEqual(['review.decide', 'thread.create', 'message.create'])
    expect(sent(client)[0].payload).toEqual({ prId: 'pr-1', commitSha: A, decision: 'rejected', note: 'fix it' })
    expect((sent(client)[2].payload as { body: string }).body).toBe('Requested changes: fix it')
    await act(() => ctx.store.dispatch({ type: 'decide-review', prId: 'pr-1', decision: 'accepted', commitSha: A }))
    expect((sent(client).at(-1)!.payload as { body: string }).body).toBe('Approved')
  })

  it('mark-merged completes the task; detected merges use fixed op ids', async () => {
    const ctx = await bootWorkspace({ tasks: [task('t1', { status: 'review' })], pullRequests: [pullRequest('pr-1', { taskId: 't1' })] })
    const { client } = ctx
    await act(() => ctx.store.dispatch({ type: 'mark-merged', prId: 'pr-1', detected: true }))
    expect(sent(client).map((o) => [o.id, o.op])).toEqual([['pr-merged-pr-1', 'pr.update'], ['pr-merged-pr-1-task', 'task.update']])
    await act(async () => client.echo(client.mutated.at(-1)!))
    const before = client.mutated.length
    await act(() => ctx.store.dispatch({ type: 'mark-merged', prId: 'pr-1', detected: true }))
    expect(client.mutated.length).toBe(before) // already merged here
  })
})

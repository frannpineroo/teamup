import { describe, expect, it } from 'vitest'
import { serverOp } from '../test/builders'
import { applyOps } from './apply'
import { emptyEntities, type Entities } from './types'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

function withTask(): Entities {
  return applyOps(emptyEntities(), [serverOp('task.create', 't1', { title: 'Login', branch: 'feat' }, 1)])
}

describe('pull request ops', () => {
  it('pr.create numbers per workspace and narrates', () => {
    const e = applyOps(withTask(), [
      serverOp('pr.create', 'pr-1', { taskId: 't1', title: ' Login ', branch: 'feat', base: 'main', headSha: A }, 2),
      serverOp('pr.create', 'pr-2', { taskId: 't1', title: 'Other', branch: 'x', base: 'main', headSha: A, draft: true }, 3),
    ])
    expect(e.pullRequests['pr-1']).toMatchObject({ number: 1, title: 'Login', state: 'open', authorId: 'user-1', taskId: 't1', branch: 'feat', base: 'main', headSha: A })
    expect(e.pullRequests['pr-2']).toMatchObject({ number: 2, state: 'draft' })
    expect(e.events.find((ev) => ev.verb === 'pr.opened' && ev.text === 'opened PR #1 “Login”')?.taskId).toBe('t1')
  })

  it('pr.update renames, drafts and narrates merges and closes', () => {
    let e = applyOps(withTask(), [serverOp('pr.create', 'pr-1', { taskId: 't1', title: 'Login', branch: 'feat', base: 'main', headSha: A }, 2)])
    e = applyOps(e, [serverOp('pr.update', 'pr-1', { title: 'Login v2', state: 'draft' }, 3)])
    expect(e.pullRequests['pr-1']).toMatchObject({ title: 'Login v2', state: 'draft' })
    e = applyOps(e, [serverOp('pr.update', 'pr-1', { state: 'merged' }, 4)])
    expect(e.events[0]).toMatchObject({ verb: 'pr.merged', text: 'merged PR #1 “Login v2”', taskId: 't1' })
  })

  it('git.push moves the head of the open PR on that branch only', () => {
    let e = applyOps(withTask(), [
      serverOp('pr.create', 'pr-1', { taskId: 't1', title: 'Login', branch: 'feat', base: 'main', headSha: A }, 2),
      serverOp('task.create', 't2', { title: 'Two' }, 3),
      serverOp('pr.create', 'pr-2', { taskId: 't2', title: 'Two', branch: 'two', base: 'main', headSha: A }, 4),
      serverOp('pr.update', 'pr-2', { state: 'closed' }, 5),
    ])
    e = applyOps(e, [serverOp('git.push', 'feat', { branch: 'feat', headSha: B, commits: 1 }, 6), serverOp('git.push', 'two', { branch: 'two', headSha: B, commits: 1 }, 7)])
    expect(e.pullRequests['pr-1'].headSha).toBe(B)
    expect(e.pullRequests['pr-2'].headSha).toBe(A)
  })

  it('review.decide belongs to the PR and narrates', () => {
    let e = applyOps(withTask(), [serverOp('pr.create', 'pr-1', { taskId: 't1', title: 'Login', branch: 'feat', base: 'main', headSha: A }, 2)])
    e = applyOps(e, [serverOp('review.decide', 'rd-1', { prId: 'pr-1', commitSha: A, decision: 'rejected', note: 'fix' }, 3, 'user-2')])
    expect(e.reviewDecisions[0]).toMatchObject({ id: 'rd-1', prId: 'pr-1', filePath: null, decision: 'rejected', note: 'fix', actorId: 'user-2' })
    expect(e.events[0]).toMatchObject({ verb: 'pr.reviewed', text: 'requested changes on PR #1', taskId: 't1' })
    e = applyOps(e, [serverOp('review.decide', 'rd-2', { prId: 'pr-1', commitSha: A, decision: 'accepted' }, 4, 'user-2')])
    expect(e.events[0].text).toBe('approved PR #1')
  })

  it('message.create keeps the anchor', () => {
    const anchor = { filePath: 'src/a.ts', line: 3, side: 'new' as const, commitSha: A }
    const e = applyOps(withTask(), [
      serverOp('thread.create', 'thread-task-t1', { kind: 'task', subjectId: 't1', visibility: 'team' }, 2),
      serverOp('message.create', 'm1', { threadId: 'thread-task-t1', body: 'why?', anchor }, 3),
    ])
    expect(e.messages.m1.anchor).toEqual(anchor)
  })
})

import { describe, expect, it } from 'vitest'
import { applyOps } from '../domain/apply'
import { fromSnapshot } from '../domain/snapshot'
import { pullRequest, serverOp, snapshotDTO, task, user } from '../test/builders'
import { buildWorkspace, currentPrOf, needsReview, needsReviewCount } from './selectors'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const viewer = { userId: 'user-1', orgRole: 'owner' as const }
const git = { tree: null, files: {} }

function entities() {
  return fromSnapshot(
    snapshotDTO({
      users: [user('user-1'), user('user-2')],
      tasks: [task('t1', { branch: 'feat' })],
      pullRequests: [pullRequest('pr-old', { number: 1, taskId: 't1', state: 'merged' }), pullRequest('pr-1', { number: 2, taskId: 't1', authorId: 'user-2', branch: 'feat' })],
    }),
    viewer,
  )
}

describe('pull request view model', () => {
  it('keeps the latest decision per reviewer and marks it stale after a push', () => {
    let e = applyOps(entities(), [
      serverOp('review.decide', 'rd-1', { prId: 'pr-1', commitSha: A, decision: 'accepted' }, 1, 'user-1'),
      serverOp('review.decide', 'rd-2', { prId: 'pr-1', commitSha: A, decision: 'rejected', note: 'fix' }, 2, 'user-1'),
    ])
    let pr = buildWorkspace(e, {}, git).pullRequests.find((p) => p.id === 'pr-1')!
    expect(pr.verdicts).toEqual([{ actorId: 'user-1', decision: 'rejected', note: 'fix', commitSha: A, at: expect.any(String), stale: false }])
    expect(needsReview(pr, 'user-1')).toBe(false)

    e = applyOps(e, [serverOp('git.push', 'feat', { branch: 'feat', headSha: B, commits: 1 }, 3, 'user-2')])
    pr = buildWorkspace(e, {}, git).pullRequests.find((p) => p.id === 'pr-1')!
    expect(pr.verdicts[0].stale).toBe(true)
    expect(needsReview(pr, 'user-1')).toBe(true)
    expect(needsReview(pr, 'user-2')).toBe(false) // the author
  })

  it('counts anchored comments and lists PRs newest first', () => {
    const e = applyOps(entities(), [
      serverOp('thread.create', 'thread-task-t1', { kind: 'task', subjectId: 't1', visibility: 'team' }, 1),
      serverOp('message.create', 'm1', { threadId: 'thread-task-t1', body: 'x', anchor: { filePath: 'a', line: 1, side: 'new', commitSha: A } }, 2),
      serverOp('message.create', 'm2', { threadId: 'thread-task-t1', body: 'plain' }, 3),
    ])
    const ws = buildWorkspace(e, {}, git)
    expect(ws.pullRequests.map((p) => p.id)).toEqual(['pr-1', 'pr-old'])
    expect(ws.pullRequests[0].comments).toBe(1)
    expect(ws.tasks[0].pr).toEqual({ id: 'pr-1', number: 2, state: 'open' })
    expect(ws.tasks[0].conversation.find((m) => m.id === 'm1')?.anchor?.line).toBe(1)
  })

  it('currentPrOf prefers the open one, else the newest', () => {
    expect(currentPrOf([{ state: 'merged', number: 3 }, { state: 'draft', number: 2 }])?.number).toBe(2)
    expect(currentPrOf([{ state: 'merged', number: 1 }, { state: 'closed', number: 4 }])?.number).toBe(4)
    expect(currentPrOf([])).toBeUndefined()
  })
})


it('counts only pull requests needing my review', () => {
  const prs = buildWorkspace(entities(), {}, git).pullRequests
  expect(needsReviewCount(prs, 'user-1')).toBe(prs.filter((pr) => needsReview(pr, 'user-1')).length)
  expect(needsReviewCount(prs, 'user-2')).toBe(0)
})

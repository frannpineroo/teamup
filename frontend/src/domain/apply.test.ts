import { describe, expect, it } from 'vitest'
import { applyOps, deriveEvent } from './apply'
import { fromSnapshot } from './snapshot'
import { serverOp, snapshotDTO, task, thread, user } from '../test/builders'

const viewer = { userId: 'user-1', orgRole: 'owner' as const }

describe('applyOps with server-shaped ops', () => {
  it('task.create creates only what the server creates (no local checklist)', () => {
    const base = fromSnapshot(snapshotDTO(), viewer)
    const op = serverOp('task.create', 'task-1', { title: 'Write spec', checklist: ['x'] } as never, 1)
    const next = applyOps(base, [op])
    expect(next.tasks['task-1']?.title).toBe('Write spec')
    expect(next.checklistByTask['task-1'] ?? []).toEqual([])
    expect(Object.keys(next.checklistItems)).toEqual([])
  })

  it('applying the server echo of an op twice does not duplicate anything', () => {
    const base = fromSnapshot(snapshotDTO(), viewer)
    const create = serverOp('task.create', 'task-1', { title: 'Once' }, 1)
    const item = serverOp('checklist.add', 'item-1', { taskId: 'task-1', text: 'step' }, 2)
    const once = applyOps(base, [create, item])
    const twice = applyOps(once, [create, item])
    expect(twice.taskOrder).toEqual(['task-1'])
    expect(twice.checklistByTask['task-1']).toEqual(['item-1'])
    expect(twice.events.filter((e) => e.id === `ev_${create.id}`)).toHaveLength(1)
  })

  it('derives the same event id and text the server writes (C4)', () => {
    const base = fromSnapshot(snapshotDTO(), viewer)
    const op = serverOp('task.create', 'task-1', { title: 'Ship' }, 1)
    const [event] = applyOps(base, [op]).events
    expect(event).toMatchObject({ id: `ev_${op.id}`, verb: 'task.create', text: 'created “Ship”', taskId: 'task-1' })
  })
})

describe('git.push', () => {
  const sha = '0123456789abcdef0123456789abcdef01234567'
  const push = (payload: Partial<{ commits: number; forced: boolean; newBranch: boolean }>, branch = 'main') =>
    serverOp('git.push', branch, { branch, headSha: sha, commits: 0, ...payload }, 9)

  it('narrates like the server', () => {
    const e = fromSnapshot(snapshotDTO(), viewer)
    const text = (op: ReturnType<typeof push>) => deriveEvent(e, op)?.text
    expect(text(push({ commits: 1 }))).toBe('pushed 1 commit to main')
    expect(text(push({ commits: 3 }))).toBe('pushed 3 commits to main')
    expect(text(push({ forced: true }))).toBe('force-pushed to main')
    expect(text(push({ newBranch: true }))).toBe('published branch main')
    const op = push({ commits: 1 })
    expect(deriveEvent(e, op)).toMatchObject({ id: `ev_${op.id}`, verb: 'git.pushed', taskId: null, filePath: null })
  })

  it('links the only task on the branch', () => {
    const e = fromSnapshot(
      snapshotDTO({ tasks: [task('t1', { branch: 'feat/a' }), task('t2', { branch: 'feat/b' }), task('t3', { branch: 'feat/b' })] }),
      viewer,
    )
    expect(deriveEvent(e, push({ commits: 1 }, 'feat/a'))?.taskId).toBe('t1')
    expect(deriveEvent(e, push({ commits: 1 }, 'feat/b'))?.taskId).toBeNull()
    expect(deriveEvent(e, push({ commits: 1 }, 'feat/c'))?.taskId).toBeNull()
  })

  it('applying it adds the event once and changes nothing else', () => {
    const e = fromSnapshot(snapshotDTO({ tasks: [task('t1')] }), viewer)
    const op = push({ commits: 1 })
    const once = applyOps(e, [op])
    expect(once.events[0].id).toBe(`ev_${op.id}`)
    expect(once.tasks).toBe(e.tasks)
    expect(applyOps(once, [op]).events.filter((ev) => ev.id === `ev_${op.id}`)).toHaveLength(1)
  })
})

describe('group administration ops', () => {
  const at = '2026-10-01T00:00:00Z'
  function withGroup() {
    const g1 = { ...thread('g1', 'chat'), title: 'Design' }
    return fromSnapshot(
      snapshotDTO({
        users: [user('u1'), user('u2'), user('u3')],
        threads: [g1],
        threadParticipants: [
          { threadId: 'g1', actorId: 'u1', actorKind: 'user', role: 'owner' },
          { threadId: 'g1', actorId: 'u2', actorKind: 'user', role: 'watcher' },
          { threadId: 'g1', actorId: 'u3', actorKind: 'user', role: 'watcher' },
        ],
        messages: [{ id: 'm1', threadId: 'g1', authorId: 'u1', authorKind: 'user', body: 'hi', createdAt: at }],
      }),
      { userId: 'u1', orgRole: 'owner' },
    )
  }

  it('thread.transfer swaps owner and watcher', () => {
    const next = applyOps(withGroup(), [serverOp('thread.transfer', 'g1', { actorId: 'u2' }, 10, 'u1')])
    const roles = Object.fromEntries(next.participantsByThread.g1.map((p) => [p.actorId, p.role]))
    expect(roles).toMatchObject({ u1: 'watcher', u2: 'owner', u3: 'watcher' })
  })

  it('thread.delete drops the thread and everything in it', () => {
    const next = applyOps(withGroup(), [serverOp('thread.delete', 'g1', { participantIds: ['u1', 'u2', 'u3'] }, 10, 'u1')])
    expect(next.threads.g1).toBeUndefined()
    expect(next.participantsByThread.g1).toBeUndefined()
    expect(next.messageIdsByThread.g1).toBeUndefined()
    expect(next.messages.m1).toBeUndefined()
  })

  it('participant.remove applies the hand-over and the deletion the server decided', () => {
    let next = applyOps(withGroup(), [serverOp('thread.participant.remove', 'g1', { actorId: 'u1', newOwnerId: 'u2' }, 10, 'u1')])
    expect(next.participantsByThread.g1.find((p) => p.actorId === 'u2')?.role).toBe('owner')
    expect(next.participantsByThread.g1.some((p) => p.actorId === 'u1')).toBe(false)
    next = applyOps(next, [serverOp('thread.participant.remove', 'g1', { actorId: 'u3', deleted: true }, 11, 'u3')])
    expect(next.threads.g1).toBeUndefined()
  })

  it('participant.add never grants owner', () => {
    const next = applyOps(withGroup(), [
      serverOp('thread.participant.add', 'g1', { actorId: 'u4', actorKind: 'user', role: 'owner' } as never, 10, 'u2'),
    ])
    expect(next.participantsByThread.g1.find((p) => p.actorId === 'u4')?.role).toBe('watcher')
  })
})

describe('labels and priority (R2)', () => {
  const base = () => fromSnapshot(snapshotDTO({ tasks: [task('t1')] }), viewer)

  it('task.create carries priority, due date and labels', () => {
    const e = applyOps(base(), [
      serverOp('label.create', 'l1', { name: 'Backend', color: 'blue' }, 1),
      serverOp('task.create', 't2', { title: 'Login', priority: 'high', dueDate: '2026-07-02', labelIds: ['l1'] }, 2),
    ])
    expect(e.tasks.t2.priority).toBe('high')
    expect(e.tasks.t2.dueDate).toBe('2026-07-02')
    expect(e.labelsByTask.t2).toEqual(['l1'])
    expect(e.labelOrder).toEqual(['l1'])
  })

  it('task.update with an empty dueDate clears it', () => {
    const e = applyOps(base(), [
      serverOp('task.update', 't1', { dueDate: '2026-07-02', priority: 'low' }, 1),
      serverOp('task.update', 't1', { dueDate: '' }, 2),
    ])
    expect(e.tasks.t1.dueDate).toBeNull()
    expect(e.tasks.t1.priority).toBe('low')
  })

  it('task.label.add is idempotent and task.label.remove drops it', () => {
    let e = applyOps(base(), [
      serverOp('label.create', 'l1', { name: 'QA', color: 'pink' }, 1),
      serverOp('task.label.add', 't1', { labelId: 'l1' }, 2),
      serverOp('task.label.add', 't1', { labelId: 'l1' }, 3),
    ])
    expect(e.labelsByTask.t1).toEqual(['l1'])
    e = applyOps(e, [serverOp('task.label.remove', 't1', { labelId: 'l1' }, 4)])
    expect(e.labelsByTask.t1).toEqual([])
  })

  it('label.update renames and label.delete clears every task', () => {
    let e = applyOps(base(), [
      serverOp('label.create', 'l1', { name: 'QA', color: 'pink' }, 1),
      serverOp('task.label.add', 't1', { labelId: 'l1' }, 2),
      serverOp('label.update', 'l1', { name: 'Quality', color: 'green' }, 3),
    ])
    expect(e.labels.l1).toMatchObject({ name: 'Quality', color: 'green' })
    e = applyOps(e, [serverOp('label.delete', 'l1', {}, 4)])
    expect(e.labels.l1).toBeUndefined()
    expect(e.labelOrder).toEqual([])
    expect(e.labelsByTask.t1).toEqual([])
  })

  it('label ops add no events', () => {
    const e = applyOps(base(), [serverOp('label.create', 'l1', { name: 'QA', color: 'pink' }, 1)])
    expect(e.events).toEqual([])
  })
})

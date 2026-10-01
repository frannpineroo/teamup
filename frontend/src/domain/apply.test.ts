import { describe, expect, it } from 'vitest'
import { applyOps, deriveEvent } from './apply'
import { fromSnapshot } from './snapshot'
import { serverOp, snapshotDTO, task } from '../test/builders'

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

import { describe, expect, it } from 'vitest'
import { applyOps } from './apply'
import { fromSnapshot } from './snapshot'
import { serverOp, snapshotDTO } from '../test/builders'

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

import { describe, expect, it } from 'vitest'
import { fromSnapshot } from './snapshot'
import { at, snapshotDTO, task, user } from '../test/builders'

describe('fromSnapshot', () => {
  it('accepts the server wire shape with every list empty', () => {
    const entities = fromSnapshot(snapshotDTO(), { userId: 'user-1', orgRole: 'owner' })
    expect(entities.workspace.id).toBe('ws-1')
    expect(entities.taskOrder).toEqual([])
    expect(entities.workspaceMemberIds).toEqual(['user-1'])
    expect(entities.orgMemberships).toEqual([{ orgId: 'org-1', userId: 'user-1', role: 'owner' }])
  })

  it('treats every snapshot user as a workspace member', () => {
    const dto = snapshotDTO({ users: [user('user-1'), user('user-2')] })
    const entities = fromSnapshot(dto, { userId: 'user-2', orgRole: 'member' })
    expect(entities.workspaceMemberIds).toEqual(['user-1', 'user-2'])
    expect(entities.orgMemberships[0]).toMatchObject({ userId: 'user-2', role: 'member' })
  })

  it('reads labels and task labels; an old snapshot without them still loads', () => {
    const now = fromSnapshot(
      snapshotDTO({
        tasks: [task('t1', { priority: 'high', dueDate: '2026-07-02' })],
        labels: [{ id: 'l1', workspaceId: 'ws-1', name: 'Backend', color: 'blue', createdBy: 'user-1', createdAt: at }],
        taskLabels: [{ taskId: 't1', labelId: 'l1' }],
      }),
      { userId: 'user-1', orgRole: 'owner' },
    )
    expect(now.labels.l1.name).toBe('Backend')
    expect(now.labelsByTask.t1).toEqual(['l1'])

    // A server from before R2 sends no labels, no taskLabels and no task priority.
    const old = snapshotDTO() as Record<string, unknown>
    delete old.labels
    delete old.taskLabels
    const { priority: _p, ...oldTask } = task('t1')
    old.tasks = [oldTask]
    const loaded = fromSnapshot(old as never, { userId: 'user-1', orgRole: 'owner' })
    expect(loaded.labels).toEqual({})
    expect(loaded.tasks.t1.priority).toBe('none')
  })
})

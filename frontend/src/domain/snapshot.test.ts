import { describe, expect, it } from 'vitest'
import { fromSnapshot } from './snapshot'
import { snapshotDTO, user } from '../test/builders'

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
})

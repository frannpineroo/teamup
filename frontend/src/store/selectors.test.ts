import { describe, expect, it } from 'vitest'
import { applyOps } from '../domain/apply'
import { fromSnapshot } from '../domain/snapshot'
import { viewerFor } from '../domain/visibility'
import { agent, item, serverOp, snapshotDTO, task, thread, user } from '../test/builders'
import { buildChannels, buildUnread, buildWorkspace, createWorkspaceBuilder, directThreadId, generalThreadId, visibleChatIds } from './selectors'

const viewer = { userId: 'user-1', orgRole: 'owner' as const }
const noGit = { tree: null, files: {} }

function entitiesWith(overrides: Parameters<typeof snapshotDTO>[0] = {}) {
  return fromSnapshot(snapshotDTO(overrides), viewer)
}

const pr = (number: number, taskId: string | null) => ({
  id: `pr-${number}`,
  workspaceId: 'ws-1',
  number,
  title: `PR ${number}`,
  state: 'open' as const,
  authorId: 'user-1',
  taskId,
})

describe('workspace index', () => {
  it('indexes members, tasks and pull requests by id', () => {
    const entities = entitiesWith({
      users: [user('user-1'), user('user-2')],
      agents: [agent('agent-1')],
      tasks: [task('task-1'), task('task-2')],
      pullRequests: [pr(7, 'task-2'), pr(8, null)],
    })
    const { workspace, index } = createWorkspaceBuilder()(entities, {}, noGit)

    expect([...index.membersById.keys()].sort()).toEqual(['agent-1', 'user-1', 'user-2'])
    expect(index.membersById.get('user-2')?.name).toBe('user-2')
    expect(index.tasksById.get('task-1')).toBe(workspace.tasks.find((t) => t.id === 'task-1'))
    expect([...index.prsByTaskId.keys()]).toEqual(['task-2'])
    expect(index.prsByTaskId.get('task-2')?.number).toBe(7)
  })

  it('links a task to its participants and its pull request', () => {
    const entities = entitiesWith({
      users: [user('user-1'), user('user-2')],
      tasks: [task('task-1')],
      taskAssignees: [{ taskId: 'task-1', actorId: 'user-2', actorKind: 'user' }],
      pullRequests: [pr(3, 'task-1')],
    })
    const { workspace, index } = createWorkspaceBuilder()(entities, {}, noGit)
    const t = workspace.tasks[0]

    expect(t.participantIds).toEqual(['user-2'])
    expect(index.membersById.get(t.participantIds[0])?.name).toBe('user-2')
    expect(t.pr).toEqual({ number: 3, title: 'PR 3', state: 'open', authorId: 'user-1', taskId: 'task-1' })
    expect(index.prsByTaskId.get('task-1')).toEqual(t.pr)
  })

  it('one-shot buildWorkspace matches the builder output', () => {
    const entities = entitiesWith({ tasks: [task('task-1')] })
    expect(buildWorkspace(entities, {}, noGit)).toEqual(createWorkspaceBuilder()(entities, {}, noGit).workspace)
  })
})

describe('per-task memoization', () => {
  const base = () =>
    entitiesWith({
      tasks: [task('task-1'), task('task-2')],
      checklistItems: [item('item-1', 'task-1', 0), item('item-2', 'task-2', 0)],
    })

  it('an op on one task keeps the other task view model by reference', () => {
    const build = createWorkspaceBuilder()
    const e0 = base()
    const before = build(e0, {}, noGit).workspace
    const entities = applyOps(e0, [serverOp('task.update', 'task-1', { title: 'Renamed' }, 1)])
    const after = build(entities, {}, noGit).workspace

    const t1 = (w: typeof before) => w.tasks.find((t) => t.id === 'task-1')!
    const t2 = (w: typeof before) => w.tasks.find((t) => t.id === 'task-2')!
    expect(t1(after).title).toBe('Renamed')
    expect(t1(after)).not.toBe(t1(before))
    expect(t2(after)).toBe(t2(before))
  })

  it('a presence-only change reuses every task and the tasks array', () => {
    const build = createWorkspaceBuilder()
    const entities = base()
    const first = build(entities, {}, noGit).workspace
    const second = build(entities, { 'user-1': { actorId: 'user-1', state: 'working' } as never }, noGit).workspace

    expect(second.tasks).toBe(first.tasks)
    expect(second.members).not.toBe(first.members)
  })

  it('an event about a task refreshes that task activity only', () => {
    const build = createWorkspaceBuilder()
    const e0 = base()
    const before = build(e0, {}, noGit).workspace
    const entities = applyOps(e0, [serverOp('task.update', 'task-1', { status: 'review' }, 1)])
    const after = build(entities, {}, noGit).workspace

    expect(after.tasks.find((t) => t.id === 'task-1')!.activity).toHaveLength(1)
    expect(after.tasks.find((t) => t.id === 'task-2')).toBe(before.tasks.find((t) => t.id === 'task-2'))
  })
})

describe('visibleChatIds', () => {
  it('shows a private chat only to its participants', () => {
    const entities = entitiesWith({
      users: [user('user-1'), user('user-2'), user('user-3')],
      threads: [thread('chat-a', 'chat', 'user-1'), thread('chat-b', 'chat', 'user-2')],
      threadParticipants: [
        { threadId: 'chat-a', actorId: 'user-1', actorKind: 'user', role: 'owner' },
        { threadId: 'chat-a', actorId: 'user-2', actorKind: 'user', role: 'owner' },
        { threadId: 'chat-b', actorId: 'user-2', actorKind: 'user', role: 'owner' },
        { threadId: 'chat-b', actorId: 'user-3', actorKind: 'user', role: 'owner' },
      ] as never,
    })
    const member = viewerFor(fromSnapshot(snapshotDTO(), { userId: 'user-1', orgRole: 'member' }), 'user-1')
    expect(visibleChatIds(entities, member, new Set())).toEqual(['chat-a'])
    expect(visibleChatIds(entities, member, new Set(['chat-a']))).toEqual([])
  })
})

describe('buildChannels', () => {
  const participants = (threadId: string, ...ids: string[]) =>
    ids.map((actorId, i) => ({ threadId, actorId, actorKind: 'user' as const, role: i === 0 ? ('owner' as const) : ('watcher' as const) }))

  it('puts General first, then only titled chats the viewer can see, oldest first', () => {
    const general = { ...thread(generalThreadId('ws-1'), 'project'), title: 'General', visibility: 'team' as const }
    const entities = entitiesWith({
      users: [user('user-1'), user('user-2'), user('user-3')],
      threads: [
        { ...thread('group-b', 'chat'), title: 'B', createdAt: '2026-01-02T00:00:00Z' },
        { ...thread('group-a', 'chat'), title: 'A', createdAt: '2026-01-01T00:00:00Z' },
        thread('direct-1', 'chat'),
        { ...thread('group-hidden', 'chat', 'user-2'), title: 'Hidden' },
        general,
      ],
      threadParticipants: [
        ...participants('group-a', 'user-1', 'user-2'),
        ...participants('group-b', 'user-1'),
        ...participants('direct-1', 'user-1', 'user-2'),
        ...participants('group-hidden', 'user-2', 'user-3'),
      ],
    })
    const viewer = viewerFor(entities, 'user-1')
    const channels = buildChannels(entities, viewer)
    expect(channels.map((c) => [c.id, c.kind, c.title])).toEqual([
      [generalThreadId('ws-1'), 'general', 'General'],
      ['group-a', 'group', 'A'],
      ['group-b', 'group', 'B'],
    ])
    expect(channels[1].participantIds).toEqual(['user-1', 'user-2'])
    expect(channels[1].ownerIds).toEqual(['user-1'])
  })

  it('General lists every workspace member and nobody owns it', () => {
    const general = { ...thread(generalThreadId('ws-1'), 'project'), title: 'General', visibility: 'team' as const }
    const entities = entitiesWith({ users: [user('user-1'), user('user-2')], threads: [general] })
    const [channel] = buildChannels(entities, viewerFor(entities, 'user-1'))
    expect(channel.participantIds.sort()).toEqual(['user-1', 'user-2'])
    expect(channel.ownerIds).toEqual([])
  })

  it('no General in the snapshot means no General channel', () => {
    const entities = entitiesWith({})
    expect(buildChannels(entities, viewerFor(entities, 'user-1'))).toEqual([])
  })
})

describe('directThreadId', () => {
  it('ignores a titled chat between the same two people', () => {
    const entities = entitiesWith({
      users: [user('user-1'), user('user-2')],
      threads: [{ ...thread('group-1', 'chat'), title: 'Pair', createdAt: '2026-01-01T00:00:00Z' }, { ...thread('direct-1', 'chat'), createdAt: '2026-01-02T00:00:00Z' }],
      threadParticipants: [
        { threadId: 'group-1', actorId: 'user-1', actorKind: 'user', role: 'owner' },
        { threadId: 'group-1', actorId: 'user-2', actorKind: 'user', role: 'watcher' },
        { threadId: 'direct-1', actorId: 'user-1', actorKind: 'user', role: 'owner' },
        { threadId: 'direct-1', actorId: 'user-2', actorKind: 'user', role: 'watcher' },
      ],
    })
    expect(directThreadId(entities, 'user-1', 'user-2')).toBe('direct-1')
  })
})

describe('buildUnread', () => {
  const msg = (id: string, threadId: string, authorId: string, createdAt: string, body = 'hi') => ({ id, threadId, authorId, authorKind: 'user' as const, body, createdAt })
  const base = () =>
    entitiesWith({
      users: [user('user-1'), user('user-2')],
      threads: [thread('g', 'chat'), thread('d', 'chat')],
      threadParticipants: [
        { threadId: 'g', actorId: 'user-1', actorKind: 'user', role: 'owner' },
        { threadId: 'd', actorId: 'user-1', actorKind: 'user', role: 'owner' },
        { threadId: 'd', actorId: 'user-2', actorKind: 'user', role: 'watcher' },
      ],
      messages: [
        msg('m1', 'g', 'user-2', '2026-01-01T00:00:01Z'),
        msg('m2', 'g', 'user-1', '2026-01-01T00:00:02Z'),
        msg('m3', 'g', 'user-2', '2026-01-01T00:00:03Z'),
        msg('m4', 'd', 'user-2', '2026-01-01T00:00:04Z'),
      ],
      threadReads: [{ threadId: 'g', userId: 'user-1', lastReadAt: '2026-01-01T00:00:01Z' }],
    })

  it('counts only other people messages after my last read', () => {
    const u = buildUnread(base(), ['g', 'd'], 'user-1', () => false)
    expect(u.byThread.g).toEqual({ count: 1, mentioned: false })
    expect(u.byThread.d).toEqual({ count: 1, mentioned: false })
    expect(u.total).toEqual({ count: 2, mentioned: false })
  })

  it('attributes a one-to-one chat to the other person', () => {
    const u = buildUnread(base(), ['g', 'd'], 'user-1', () => false)
    expect(u.byMember['user-2']).toEqual({ count: 1, mentioned: false })
    expect(u.byMember['user-1']).toBeUndefined()
  })

  it('flags a mention and never counts my own messages', () => {
    const u = buildUnread(base(), ['g'], 'user-1', (body) => body === 'hi')
    expect(u.byThread.g.mentioned).toBe(true)
    const onlyMine = buildUnread(base(), ['g'], 'user-2', () => true)
    expect(onlyMine.byThread.g).toEqual({ count: 1, mentioned: true })
  })

  it('ignores reads of other people', () => {
    const e = base()
    const others = { ...e, readsByThread: { g: [{ threadId: 'g', userId: 'user-2', lastReadAt: '2027-01-01T00:00:00Z' }] } }
    expect(buildUnread(others, ['g'], 'user-1', () => false).byThread.g.count).toBe(2)
  })

  it('compares times as instants, not as text (Go trims trailing zeros)', () => {
    const e = entitiesWith({
      users: [user('user-1'), user('user-2')],
      threads: [thread('g', 'chat')],
      threadParticipants: [{ threadId: 'g', actorId: 'user-1', actorKind: 'user', role: 'owner' }],
      messages: [
        { id: 'a', threadId: 'g', authorId: 'user-2', authorKind: 'user', body: 'x', createdAt: '2026-01-01T00:00:02.1Z' },
        { id: 'b', threadId: 'g', authorId: 'user-2', authorKind: 'user', body: 'y', createdAt: '2026-01-01T00:00:03Z' },
      ],
      threadReads: [{ threadId: 'g', userId: 'user-1', lastReadAt: '2026-01-01T00:00:02.123Z' }],
    })
    expect(buildUnread(e, ['g'], 'user-1', () => false).byThread.g.count).toBe(1)
  })
})

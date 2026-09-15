import { describe, expect, it } from 'vitest'
import { buildMockPresence, buildMockSnapshot, MOCK_DEFAULT_USER_ID } from '../client/mock/fixtures/toSnapshot'
import { fromSnapshot } from '../domain/snapshot'
import type { Id, Presence } from '../domain/types'
import { buildChat, buildProjectFile, buildTask, buildWorkspace, visibleChatIds } from './selectors'
import { viewerFor } from '../domain/visibility'

function setup() {
  const entities = fromSnapshot(buildMockSnapshot())
  const presence: Record<Id, Presence> = {}
  for (const p of buildMockPresence()) presence[p.actorId] = p
  return { entities, presence }
}

describe('buildWorkspace', () => {
  it('projects the normalized snapshot into the legacy view model', () => {
    const { entities, presence } = setup()
    const ws = buildWorkspace(entities, presence, {}, { tree: null, files: {} })

    expect(ws.id).toBe(entities.workspace.id)
    expect(ws.name).toBe(entities.workspace.name)
    expect(ws.members.length).toBeGreaterThan(0)
    expect(ws.tasks.length).toBeGreaterThan(0)
    expect(ws.pullRequests.length).toBeGreaterThan(0)
    // Every task the fixture seeds gets its own thread, so conversations round-trip.
    const withConversation = ws.tasks.find((t) => t.conversation.length > 0)
    expect(withConversation).toBeDefined()
  })

  it('merges a presence override on top of real presence without touching the source', () => {
    const { entities, presence } = setup()
    const agentId = Object.keys(entities.agents)[0]
    const ws = buildWorkspace(entities, presence, { [agentId]: { state: 'paused', activity: 'Paused' } }, { tree: null, files: {} })
    const member = ws.members.find((m) => m.id === agentId)
    expect(member?.state).toBe('paused')
    expect(member?.activity).toBe('Paused')
    // The override must not have mutated the underlying presence map.
    expect(presence[agentId]?.state).not.toBe('paused')
  })
})

describe('buildTask', () => {
  it('derives remaining items from unchecked checklist entries', () => {
    const { entities } = setup()
    const taskId = entities.taskOrder[0]
    const task = buildTask(entities, taskId)
    expect(task).toBeDefined()
    const checklistIds = entities.checklistByTask[taskId] ?? []
    const expectedRemaining = checklistIds
      .map((id) => entities.checklistItems[id])
      .filter((item) => !item.done).length
    expect(task!.remaining.length).toBe(expectedRemaining)
  })

  it('returns undefined for an unknown task id', () => {
    const { entities } = setup()
    expect(buildTask(entities, 'nope')).toBeUndefined()
  })
})

describe('visibleChatIds / buildChat', () => {
  it('only shows chats the viewer participates in, or that are org/team visible', () => {
    const { entities } = setup()
    const viewer = viewerFor(entities, MOCK_DEFAULT_USER_ID)
    const ids = visibleChatIds(entities, viewer, new Set())
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) {
      const chat = buildChat(entities, id, {})
      expect(chat).toBeDefined()
      const isParticipant = chat!.ownerId === MOCK_DEFAULT_USER_ID || chat!.watcherIds.includes(MOCK_DEFAULT_USER_ID)
      expect(isParticipant).toBe(true)
    }
  })

  it('excludes the chat agent from watcherIds', () => {
    const { entities } = setup()
    const viewer = viewerFor(entities, MOCK_DEFAULT_USER_ID)
    const [id] = visibleChatIds(entities, viewer, new Set())
    const chat = buildChat(entities, id, {})
    expect(chat!.watcherIds).not.toContain(chat!.agentId)
  })

  it('applies a local hidden-chat filter', () => {
    const { entities } = setup()
    const viewer = viewerFor(entities, MOCK_DEFAULT_USER_ID)
    const all = visibleChatIds(entities, viewer, new Set())
    const hidden = visibleChatIds(entities, viewer, new Set([all[0]]))
    expect(hidden).not.toContain(all[0])
    expect(hidden.length).toBe(all.length - 1)
  })
})

describe('buildProjectFile', () => {
  it('flags which tasks reference a file', () => {
    const { entities, presence } = setup()
    const [taskId, paths] = Object.entries(entities.filesByTask).find(([, p]) => p.length > 0)!
    const file = buildProjectFile(entities, presence, paths[0], { status: 'ready', content: 'x' })
    expect(file.usedByTaskIds).toContain(taskId)
  })

  it('omits loading and error git entries from fileContents', () => {
    const { entities, presence } = setup()
    const ws = buildWorkspace(entities, presence, {}, {
      tree: null,
      files: {
        'src/loading.ts': { status: 'loading' },
        'src/broken.ts': { status: 'error', message: 'file unavailable' },
        'src/ready.ts': { status: 'ready', content: 'hello' },
      },
    })
    expect(ws.fileContents['src/loading.ts']).toBeUndefined()
    expect(ws.fileContents['src/broken.ts']).toBeUndefined()
    expect(ws.fileContents['src/ready.ts']?.content).toBe('hello')
  })
})

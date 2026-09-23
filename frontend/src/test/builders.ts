/** Test data built inside each test with generic ids. Never import this from app code. */
import type { Session, SnapshotDTO } from '../client/types'
import type { Op, OpName, OpPayloads } from '../domain/ops'
import { entityTypeFor } from '../domain/ops'
import type { Agent, ChecklistItem, OrgRole, Task, Thread, User } from '../domain/types'

export const at = '2026-01-01T00:00:00Z'

export function user(id: string, name = id): User {
  return { id, email: `${id}@example.test`, name, initials: name.slice(0, 2).toUpperCase(), title: null, avatarUrl: null }
}

export function snapshotDTO(overrides: Partial<SnapshotDTO> = {}): SnapshotDTO {
  return {
    seq: 0,
    workspace: { id: 'ws-1', orgId: 'org-1', name: 'Workspace', repoUrl: null, defaultBranch: 'main' },
    org: { id: 'org-1', name: 'Org', slug: 'org', licenseKind: 'standard' },
    users: [user('user-1')],
    agents: [],
    tasks: [],
    taskAssignees: [],
    checklistItems: [],
    taskFiles: [],
    taskChanges: [],
    taskTests: [],
    pullRequests: [],
    threads: [],
    threadParticipants: [],
    threadContexts: [],
    chatConfigs: [],
    messages: [],
    threadReads: [],
    events: [],
    reviewDecisions: [],
    integrations: [],
    ...overrides,
  }
}

export function session(userId = 'user-1', role: OrgRole = 'owner'): Session {
  const dto = snapshotDTO()
  return { user: user(userId), orgs: [{ ...dto.org, role }], workspaces: [{ ...dto.workspace, role }] }
}

let n = 0
export function serverOp<K extends OpName>(
  op: K,
  entityId: string,
  payload: OpPayloads[K],
  seq: number,
  actorId = 'user-1',
): Op<K> {
  n += 1
  return { id: `op-${n}`, seq, op, entityType: entityTypeFor(op), entityId, payload, actorId, actorKind: 'user', at }
}

export function agent(id: string, name = id): Agent {
  return { id, orgId: 'org-1', name, initials: name.slice(0, 1).toUpperCase(), provider: 'Claude', model: 'Opus', label: null, systemPrompt: null }
}

export function thread(id: string, kind: Thread['kind'], createdBy = 'user-1'): Thread {
  return { id, workspaceId: 'ws-1', kind, subjectId: null, title: null, visibility: 'private', createdBy, createdAt: at }
}

/** Snapshot overrides with private chats owned by user-1, each bound to agent-1. */
export function chats(...ids: string[]): Partial<SnapshotDTO> {
  return {
    agents: [agent('agent-1')],
    threads: ids.map((id) => thread(id, 'chat')),
    threadParticipants: ids.map((id) => ({ threadId: id, actorId: 'user-1', actorKind: 'user' as const, role: 'owner' as const })),
    chatConfigs: ids.map((id) => ({ threadId: id, agentId: 'agent-1', model: 'Claude Sonnet', branch: 'main' })),
  }
}

export function task(id: string, overrides: Partial<Task> = {}): Task {
  return { id, workspaceId: 'ws-1', seq: 1, title: id, description: '', status: 'backlog', progress: 0, branch: null, createdBy: 'user-1', createdAt: at, updatedAt: at, ...overrides }
}

export function item(id: string, taskId: string, position: number, text = id): ChecklistItem {
  return { id, taskId, text, done: false, position }
}

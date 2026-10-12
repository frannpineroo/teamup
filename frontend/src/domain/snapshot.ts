/** Normalizes the flat wire snapshot into the keyed store shape. */

import type { SnapshotDTO } from '../client/types'
import { emptyEntities, type Entities, type Id, type OrgRole } from './types'

function byId<T extends { id: Id }>(rows: T[]): Record<Id, T> {
  const out: Record<Id, T> = {}
  for (const row of rows) out[row.id] = row
  return out
}

function group<T, K extends string>(rows: T[], key: (row: T) => K): Record<K, T[]> {
  const out = {} as Record<K, T[]>
  for (const row of rows) {
    const k = key(row)
    ;(out[k] ??= []).push(row)
  }
  return out
}

/** The snapshot (`shared/api.md`) carries no memberships. The viewer's org role comes from
 * the session; the snapshot's users (the org members) stand in for the workspace members. */
export function fromSnapshot(dto: SnapshotDTO, viewer: { userId: Id; orgRole: OrgRole }): Entities {
  const base = emptyEntities()
  const messagesSorted = [...dto.messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  return {
    ...base,
    org: dto.org,
    workspace: dto.workspace,
    users: byId(dto.users),
    agents: byId(dto.agents),
    orgMemberships: [{ orgId: dto.org.id, userId: viewer.userId, role: viewer.orgRole }],
    workspaceMemberIds: dto.users.map((u) => u.id),
    // A server from before R2 sends no priority, labels or taskLabels.
    tasks: byId(dto.tasks.map((t) => ({ ...t, priority: t.priority ?? 'none' }))),
    taskOrder: [...dto.tasks]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((t) => t.id),
    assigneesByTask: group(dto.taskAssignees, (a) => a.taskId),
    labels: byId(dto.labels ?? []),
    labelOrder: (dto.labels ?? []).map((l) => l.id),
    labelsByTask: Object.fromEntries(
      Object.entries(group(dto.taskLabels ?? [], (tl) => tl.taskId)).map(([taskId, rows]) => [taskId, rows.map((tl) => tl.labelId)]),
    ),
    checklistItems: byId(dto.checklistItems),
    checklistByTask: Object.fromEntries(
      Object.entries(group(dto.checklistItems, (c) => c.taskId)).map(([taskId, items]) => [
        taskId,
        items.sort((a, b) => a.position - b.position).map((i) => i.id),
      ]),
    ),
    filesByTask: Object.fromEntries(
      Object.entries(group(dto.taskFiles, (f) => f.taskId)).map(([taskId, files]) => [
        taskId,
        files.map((f) => f.filePath),
      ]),
    ),
    changesByTask: group(dto.taskChanges, (c) => c.taskId),
    testsByTask: group(dto.taskTests, (t) => t.taskId),
    pullRequests: byId(dto.pullRequests),
    threads: byId(dto.threads),
    participantsByThread: group(dto.threadParticipants, (p) => p.threadId),
    contextsByThread: group(dto.threadContexts, (c) => c.threadId),
    chatConfigs: Object.fromEntries(dto.chatConfigs.map((c) => [c.threadId, c])),
    messages: byId(messagesSorted),
    messageIdsByThread: Object.fromEntries(
      Object.entries(group(messagesSorted, (m) => m.threadId)).map(([threadId, rows]) => [
        threadId,
        rows.map((m) => m.id),
      ]),
    ),
    readsByThread: group(dto.threadReads, (r) => r.threadId),
    events: [...dto.events].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    reviewDecisions: [...dto.reviewDecisions].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    integrations: dto.integrations,
  }
}

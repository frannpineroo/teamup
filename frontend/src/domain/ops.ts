/**
 * The op vocabulary from `shared/api.md`. An op is the unit of both mutation and
 * replication: the UI dispatches ops, the reducer applies ops, and ops arriving from the
 * server take the exact same path. That symmetry is what makes real-time collaboration
 * work without a second code path for "remote" changes.
 */

import type { ActorKind, ContextKind, Id, LabelColor, MessageAnchor, PrState, ReviewDecisionKind, TaskPriority, TaskStatus, ThreadKind, ThreadVisibility, Timestamp } from './types'

export type OpName =
  | 'task.create'
  | 'task.update'
  | 'task.assign'
  | 'task.unassign'
  | 'task.file.add'
  | 'task.file.remove'
  | 'task.label.add'
  | 'task.label.remove'
  | 'label.create'
  | 'label.update'
  | 'label.delete'
  | 'checklist.add'
  | 'checklist.update'
  | 'checklist.remove'
  | 'thread.create'
  | 'thread.update'
  | 'thread.participant.add'
  | 'thread.participant.remove'
  | 'thread.context.add'
  | 'thread.context.remove'
  | 'thread.config.update'
  | 'thread.read'
  | 'thread.transfer'
  | 'thread.delete'
  | 'message.create'
  | 'message.update'
  | 'pr.create'
  | 'pr.update'
  | 'review.decide'
  | 'agent.run.start'
  | 'agent.run.update'
  | 'git.push'

export type OpPayloads = {
  'task.create': {
    title: string
    description?: string
    status?: TaskStatus
    branch?: string | null
    assigneeIds?: Id[]
    priority?: TaskPriority
    dueDate?: string
    labelIds?: Id[]
  }
  'task.update': Partial<{
    title: string
    description: string
    status: TaskStatus
    progress: number
    branch: string | null
    priority: TaskPriority
    // '' clears the date
    dueDate: string
  }>
  'task.assign': { actorId: Id; actorKind: ActorKind }
  'task.unassign': { actorId: Id }
  'task.file.add': { filePath: string }
  'task.file.remove': { filePath: string }
  'task.label.add': { labelId: Id }
  'task.label.remove': { labelId: Id }
  'label.create': { name: string; color?: LabelColor }
  'label.update': Partial<{ name: string; color: LabelColor }>
  'label.delete': Record<string, never>
  'checklist.add': { taskId: Id; text: string; position?: number }
  'checklist.update': Partial<{ text: string; done: boolean; position: number }>
  'checklist.remove': Record<string, never>
  'thread.create': {
    kind: ThreadKind
    subjectId?: string | null
    title?: string | null
    visibility: ThreadVisibility
    participantIds?: Id[]
    agentId?: Id
    model?: string
    branch?: string
  }
  'thread.update': Partial<{ title: string | null; visibility: ThreadVisibility }>
  'thread.participant.add': { actorId: Id; actorKind: ActorKind }
  // The server adds newOwnerId (owner hand-over) or deleted (the group emptied) on apply.
  'thread.participant.remove': { actorId: Id; newOwnerId?: Id; deleted?: boolean }
  'thread.transfer': { actorId: Id }
  // The server fills participantIds: the thread is gone, so its audience travels here.
  'thread.delete': { participantIds?: Id[] }
  'thread.context.add': { kind: ContextKind; value: string }
  'thread.context.remove': { kind: ContextKind; value: string }
  'thread.config.update': Partial<{ agentId: Id; model: string; branch: string }>
  'thread.read': { lastReadAt: Timestamp }
  'message.create': { threadId: Id; body: string; authorKind?: ActorKind; anchor?: MessageAnchor }
  'message.update': { body: string }
  'pr.create': { taskId: Id; title: string; branch: string; base: string; headSha: string; draft?: boolean }
  'pr.update': Partial<{ title: string; state: PrState }>
  'review.decide': { prId: Id; commitSha: string; decision: ReviewDecisionKind; note?: string | null }
  'agent.run.start': { agentId: Id; taskId?: Id | null; threadId?: Id | null }
  'agent.run.update': { status: string; error?: string | null }
  /** Sent by the desktop for each push it reads from the clone's reflog. */
  'git.push': { branch: string; headSha: string; commits: number; forced?: boolean; newBranch?: boolean }
}

export type Op<K extends OpName = OpName> = {
  id: Id
  op: K
  entityType: string
  entityId: Id
  payload: OpPayloads[K]
  actorId: Id
  actorKind: ActorKind
  clientId?: string
  at: Timestamp
  /** Assigned by the server. Absent while an op is still optimistic. */
  seq?: number
}

export type AnyOp = Op<OpName>

const ENTITY_BY_OP: Record<OpName, string> = {
  'task.create': 'task',
  'task.update': 'task',
  'task.assign': 'task',
  'task.unassign': 'task',
  'task.file.add': 'task',
  'task.file.remove': 'task',
  'task.label.add': 'task',
  'task.label.remove': 'task',
  'label.create': 'label',
  'label.update': 'label',
  'label.delete': 'label',
  'checklist.add': 'checklistItem',
  'checklist.update': 'checklistItem',
  'checklist.remove': 'checklistItem',
  'thread.create': 'thread',
  'thread.update': 'thread',
  'thread.participant.add': 'thread',
  'thread.participant.remove': 'thread',
  'thread.context.add': 'thread',
  'thread.context.remove': 'thread',
  'thread.config.update': 'thread',
  'thread.read': 'thread',
  'thread.transfer': 'thread',
  'thread.delete': 'thread',
  'message.create': 'message',
  'message.update': 'message',
  'pr.create': 'pullRequest',
  'pr.update': 'pullRequest',
  'review.decide': 'reviewDecision',
  'agent.run.start': 'agentRun',
  'agent.run.update': 'agentRun',
  'git.push': 'branch',
}

export function entityTypeFor(op: OpName): string {
  return ENTITY_BY_OP[op]
}

let counter = 0

/** Monotonic-enough local id. Collision-safe within a session, which is all it needs. */
export function localId(prefix = 'id'): string {
  counter += 1
  const random = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${random}`
}

export function nowIso(): string {
  return new Date().toISOString()
}

export type OpAuthor = { actorId: Id; actorKind: ActorKind; clientId?: string }

/** Builds a well-formed op. `entityId` is generated when the op creates the entity. */
export function makeOp<K extends OpName>(
  author: OpAuthor,
  op: K,
  entityId: Id,
  payload: OpPayloads[K],
): Op<K> {
  return {
    id: localId('op'),
    op,
    entityType: entityTypeFor(op),
    entityId,
    payload,
    actorId: author.actorId,
    actorKind: author.actorKind,
    clientId: author.clientId,
    at: nowIso(),
  }
}

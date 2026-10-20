/**
 * Pure op application over normalized entities.
 *
 * Every mutation in the app funnels through here: a local optimistic write and an op
 * replicated from another device follow the identical path, so there is no "remote
 * change" branch to keep in sync with the local one.
 *
 * Only the slices an op actually touches are copied; cloning the whole workspace on every
 * small action would not survive incremental sync.
 */

import type { AnyOp, Op } from './ops'
import type {
  ActorKind,
  ChatConfig,
  ChecklistItem,
  Entities,
  Id,
  Label,
  Message,
  PullRequest,
  Task,
  Thread,
  ThreadParticipant,
  WorkEvent,
} from './types'
import { LABEL_COLORS } from './types'

const MAX_EVENTS = 200

function nextSeq(entities: Entities): number {
  return Object.values(entities.tasks).reduce((max, t) => Math.max(max, t.seq), 0) + 1
}

/** Appends once: the same op can arrive twice (outbox replay, then the server echo). */
function pushOrdered<T>(list: T[] | undefined, item: T): T[] {
  if (list?.includes(item)) return list
  return [...(list ?? []), item]
}

function actorName(entities: Entities, actorId: Id): string {
  return entities.users[actorId]?.name ?? entities.agents[actorId]?.name ?? 'Someone'
}

function statusLabel(status: string): string {
  return status.replace('_', ' ')
}

/**
 * Events are narration derived deterministically from ops, so a client that is offline
 * still sees its own activity, and a client that reconnects rebuilds the same feed the
 * server stored. The event id is derived from the op id, which makes replay idempotent.
 */
export function deriveEvent(entities: Entities, op: AnyOp): WorkEvent | null {
  const base = {
    id: `ev_${op.id}`,
    workspaceId: entities.workspace.id,
    actorId: op.actorId,
    actorKind: op.actorKind,
    createdAt: op.at,
  }

  switch (op.op) {
    case 'task.create': {
      const payload = op.payload as Op<'task.create'>['payload']
      return { ...base, verb: op.op, text: `created “${payload.title}”`, taskId: op.entityId, filePath: null }
    }
    case 'task.update': {
      const payload = op.payload as Op<'task.update'>['payload']
      if (payload.status) {
        return {
          ...base,
          verb: op.op,
          text: `moved “${entities.tasks[op.entityId]?.title ?? 'a task'}” to ${statusLabel(payload.status)}`,
          taskId: op.entityId,
          filePath: null,
        }
      }
      if (payload.title) {
        return { ...base, verb: op.op, text: `renamed a task to “${payload.title}”`, taskId: op.entityId, filePath: null }
      }
      return null
    }
    case 'task.assign': {
      const payload = op.payload as Op<'task.assign'>['payload']
      return {
        ...base,
        verb: op.op,
        text: `assigned ${actorName(entities, payload.actorId)} to “${entities.tasks[op.entityId]?.title ?? 'a task'}”`,
        taskId: op.entityId,
        filePath: null,
      }
    }
    case 'pr.create': {
      const pr = entities.pullRequests[op.entityId]
      if (!pr) return null
      return { ...base, verb: 'pr.opened', text: `opened PR #${pr.number} “${pr.title}”`, taskId: pr.taskId ?? null, filePath: null }
    }
    case 'pr.update': {
      const payload = op.payload as Op<'pr.update'>['payload']
      const pr = entities.pullRequests[op.entityId]
      if (!pr || (payload.state !== 'merged' && payload.state !== 'closed')) return null
      return { ...base, verb: `pr.${payload.state}`, text: `${payload.state} PR #${pr.number} “${pr.title}”`, taskId: pr.taskId ?? null, filePath: null }
    }
    case 'review.decide': {
      const payload = op.payload as Op<'review.decide'>['payload']
      const pr = entities.pullRequests[payload.prId]
      if (!pr) return null
      const text = payload.decision === 'accepted' ? `approved PR #${pr.number}` : `requested changes on PR #${pr.number}`
      return { ...base, verb: 'pr.reviewed', text, taskId: pr.taskId ?? null, filePath: null }
    }
    case 'agent.run.start': {
      const payload = op.payload as Op<'agent.run.start'>['payload']
      const task = payload.taskId ? entities.tasks[payload.taskId] : undefined
      return {
        ...base,
        actorId: payload.agentId,
        actorKind: 'agent' as ActorKind,
        verb: op.op,
        text: task ? `started on “${task.title}”` : 'started working',
        taskId: payload.taskId ?? null,
        filePath: null,
      }
    }
    case 'git.push': {
      const payload = op.payload as Op<'git.push'>['payload']
      const onBranch = Object.values(entities.tasks).filter((t) => t.branch === payload.branch)
      const text = payload.newBranch
        ? `published branch ${payload.branch}`
        : payload.forced
          ? `force-pushed to ${payload.branch}`
          : `pushed ${payload.commits} ${payload.commits === 1 ? 'commit' : 'commits'} to ${payload.branch}`
      return { ...base, verb: 'git.pushed', text, taskId: onBranch.length === 1 ? onBranch[0].id : null, filePath: null }
    }
    // Conversation is not work narration; the activity feed stays about the project.
    default:
      return null
  }
}

function withEvent(entities: Entities, op: AnyOp): Entities {
  const event = deriveEvent(entities, op)
  if (!event) return entities
  if (entities.events.some((e) => e.id === event.id)) return entities
  return { ...entities, events: [event, ...entities.events].slice(0, MAX_EVENTS) }
}

function applyTaskCreate(entities: Entities, op: Op<'task.create'>): Entities {
  const { payload } = op
  const task: Task = {
    id: op.entityId,
    workspaceId: entities.workspace.id,
    seq: nextSeq(entities),
    title: payload.title,
    description: payload.description ?? '',
    status: payload.status ?? 'backlog',
    progress: 0,
    branch: payload.branch ?? null,
    priority: payload.priority ?? 'none',
    dueDate: payload.dueDate || null,
    createdBy: op.actorId,
    createdAt: op.at,
    updatedAt: op.at,
  }
  const assignees = (payload.assigneeIds ?? []).map((actorId) => ({
    taskId: task.id,
    actorId,
    actorKind: (entities.agents[actorId] ? 'agent' : 'user') as ActorKind,
  }))
  return {
    ...entities,
    tasks: { ...entities.tasks, [task.id]: task },
    taskOrder: [task.id, ...entities.taskOrder.filter((id) => id !== task.id)],
    assigneesByTask: { ...entities.assigneesByTask, [task.id]: assignees },
    labelsByTask: { ...entities.labelsByTask, [task.id]: (payload.labelIds ?? []).filter((id) => entities.labels[id]) },
    checklistByTask: { ...entities.checklistByTask, [task.id]: entities.checklistByTask[task.id] ?? [] },
    filesByTask: { ...entities.filesByTask, [task.id]: [] },
    changesByTask: { ...entities.changesByTask, [task.id]: [] },
    testsByTask: { ...entities.testsByTask, [task.id]: [] },
  }
}

function applyTaskUpdate(entities: Entities, op: Op<'task.update'>): Entities {
  const task = entities.tasks[op.entityId]
  if (!task) return entities
  const { dueDate, ...rest } = op.payload
  const next: Task = { ...task, ...rest, updatedAt: op.at }
  if (dueDate !== undefined) next.dueDate = dueDate || null
  // Completing a task implies full progress; the UI used to special-case this and the
  // rule belongs with the data, not the button that happened to trigger it.
  if (op.payload.status === 'completed' && op.payload.progress === undefined) next.progress = 100
  return { ...entities, tasks: { ...entities.tasks, [task.id]: next } }
}

function applyTaskAssign(entities: Entities, op: Op<'task.assign'>): Entities {
  const task = entities.tasks[op.entityId]
  if (!task) return entities
  const current = entities.assigneesByTask[task.id] ?? []
  if (current.some((a) => a.actorId === op.payload.actorId)) return entities
  return {
    ...entities,
    assigneesByTask: {
      ...entities.assigneesByTask,
      [task.id]: [...current, { taskId: task.id, ...op.payload }],
    },
  }
}

function applyTaskUnassign(entities: Entities, op: Op<'task.unassign'>): Entities {
  const current = entities.assigneesByTask[op.entityId]
  if (!current) return entities
  return {
    ...entities,
    assigneesByTask: {
      ...entities.assigneesByTask,
      [op.entityId]: current.filter((a) => a.actorId !== op.payload.actorId),
    },
  }
}

function applyLabelCreate(entities: Entities, op: Op<'label.create'>): Entities {
  if (entities.labels[op.entityId]) return entities
  const label: Label = {
    id: op.entityId,
    workspaceId: entities.workspace.id,
    name: op.payload.name.trim(),
    color: op.payload.color ?? LABEL_COLORS[entities.labelOrder.length % LABEL_COLORS.length],
    createdBy: op.actorId,
    createdAt: op.at,
  }
  return { ...entities, labels: { ...entities.labels, [label.id]: label }, labelOrder: [...entities.labelOrder, label.id] }
}

function applyLabelUpdate(entities: Entities, op: Op<'label.update'>): Entities {
  const label = entities.labels[op.entityId]
  if (!label) return entities
  const name = op.payload.name?.trim()
  const next: Label = { ...label, ...(name ? { name } : {}), ...(op.payload.color ? { color: op.payload.color } : {}) }
  return { ...entities, labels: { ...entities.labels, [label.id]: next } }
}

function applyLabelDelete(entities: Entities, op: Op<'label.delete'>): Entities {
  if (!entities.labels[op.entityId]) return entities
  const { [op.entityId]: _gone, ...labels } = entities.labels
  const labelsByTask: Record<Id, Id[]> = {}
  for (const [taskId, ids] of Object.entries(entities.labelsByTask)) {
    labelsByTask[taskId] = ids.includes(op.entityId) ? ids.filter((id) => id !== op.entityId) : ids
  }
  return { ...entities, labels, labelOrder: entities.labelOrder.filter((id) => id !== op.entityId), labelsByTask }
}

function applyTaskLabel(entities: Entities, op: Op<'task.label.add' | 'task.label.remove'>): Entities {
  if (!entities.tasks[op.entityId]) return entities
  const current = entities.labelsByTask[op.entityId] ?? []
  const { labelId } = op.payload
  const next =
    op.op === 'task.label.add'
      ? current.includes(labelId) || !entities.labels[labelId]
        ? current
        : [...current, labelId]
      : current.filter((id) => id !== labelId)
  if (next === current) return entities
  return { ...entities, labelsByTask: { ...entities.labelsByTask, [op.entityId]: next } }
}

function applyTaskFile(entities: Entities, op: Op<'task.file.add' | 'task.file.remove'>): Entities {
  const current = entities.filesByTask[op.entityId] ?? []
  const path = op.payload.filePath
  const next =
    op.op === 'task.file.add'
      ? current.includes(path)
        ? current
        : [...current, path]
      : current.filter((p) => p !== path)
  if (next === current) return entities
  return { ...entities, filesByTask: { ...entities.filesByTask, [op.entityId]: next } }
}

function applyChecklistAdd(entities: Entities, op: Op<'checklist.add'>): Entities {
  const { taskId } = op.payload
  const ids = entities.checklistByTask[taskId] ?? []
  const item: ChecklistItem = {
    id: op.entityId,
    taskId,
    text: op.payload.text,
    done: false,
    position: op.payload.position ?? ids.length,
  }
  return {
    ...entities,
    checklistItems: { ...entities.checklistItems, [item.id]: item },
    checklistByTask: { ...entities.checklistByTask, [taskId]: pushOrdered(ids, item.id) },
  }
}

function applyChecklistUpdate(entities: Entities, op: Op<'checklist.update'>): Entities {
  const item = entities.checklistItems[op.entityId]
  if (!item) return entities
  const checklistItems = { ...entities.checklistItems, [item.id]: { ...item, ...op.payload } }
  if (op.payload.position === undefined) return { ...entities, checklistItems }
  // A move changes positions: keep the task's list in position order, as the snapshot does.
  const ids = [...(entities.checklistByTask[item.taskId] ?? [])].sort(
    (a, b) => (checklistItems[a]?.position ?? 0) - (checklistItems[b]?.position ?? 0),
  )
  return { ...entities, checklistItems, checklistByTask: { ...entities.checklistByTask, [item.taskId]: ids } }
}

function applyChecklistRemove(entities: Entities, op: Op<'checklist.remove'>): Entities {
  const item = entities.checklistItems[op.entityId]
  if (!item) return entities
  const { [item.id]: _removed, ...rest } = entities.checklistItems
  return {
    ...entities,
    checklistItems: rest,
    checklistByTask: {
      ...entities.checklistByTask,
      [item.taskId]: (entities.checklistByTask[item.taskId] ?? []).filter((id) => id !== item.id),
    },
  }
}

function applyThreadCreate(entities: Entities, op: Op<'thread.create'>): Entities {
  const { payload } = op
  const thread: Thread = {
    id: op.entityId,
    workspaceId: entities.workspace.id,
    kind: payload.kind,
    subjectId: payload.subjectId ?? null,
    title: payload.title ?? null,
    visibility: payload.visibility,
    createdBy: op.actorId,
    createdAt: op.at,
  }
  const participants: ThreadParticipant[] = [
    { threadId: thread.id, actorId: op.actorId, actorKind: op.actorKind, role: 'owner' },
    ...(payload.participantIds ?? [])
      .filter((id) => id !== op.actorId)
      .map((actorId) => ({
        threadId: thread.id,
        actorId,
        actorKind: (entities.agents[actorId] ? 'agent' : 'user') as ActorKind,
        role: 'watcher' as const,
      })),
  ]
  const next: Entities = {
    ...entities,
    threads: { ...entities.threads, [thread.id]: thread },
    participantsByThread: { ...entities.participantsByThread, [thread.id]: participants },
    contextsByThread: { ...entities.contextsByThread, [thread.id]: [] },
    messageIdsByThread: { ...entities.messageIdsByThread, [thread.id]: [] },
  }
  if (payload.kind === 'chat' && payload.agentId) {
    const config: ChatConfig = {
      threadId: thread.id,
      agentId: payload.agentId,
      model: payload.model ?? '',
      branch: payload.branch ?? entities.workspace.defaultBranch,
    }
    next.chatConfigs = { ...entities.chatConfigs, [thread.id]: config }
  }
  return next
}

function applyThreadUpdate(entities: Entities, op: Op<'thread.update'>): Entities {
  const thread = entities.threads[op.entityId]
  if (!thread) return entities
  return { ...entities, threads: { ...entities.threads, [thread.id]: { ...thread, ...op.payload } } }
}

function applyParticipant(
  entities: Entities,
  op: Op<'thread.participant.add' | 'thread.participant.remove'>,
): Entities {
  const current = entities.participantsByThread[op.entityId] ?? []
  if (op.op === 'thread.participant.remove') {
    const payload = op.payload as Op<'thread.participant.remove'>['payload']
    if (payload.deleted) return dropThread(entities, op.entityId)
    return {
      ...entities,
      participantsByThread: {
        ...entities.participantsByThread,
        [op.entityId]: current
          .filter((p) => p.actorId !== payload.actorId)
          .map((p) => (p.actorId === payload.newOwnerId ? { ...p, role: 'owner' as const } : p)),
      },
    }
  }
  const payload = op.payload as Op<'thread.participant.add'>['payload']
  if (current.some((p) => p.actorId === payload.actorId)) return entities
  return {
    ...entities,
    participantsByThread: {
      ...entities.participantsByThread,
      [op.entityId]: [
        ...current,
        {
          threadId: op.entityId,
          actorId: payload.actorId,
          actorKind: payload.actorKind,
          // Owners change only through thread.transfer or the leaving hand-over.
          role: 'watcher',
        },
      ],
    },
  }
}

/** Removes a thread and everything hanging from it. */
function dropThread(entities: Entities, threadId: Id): Entities {
  const messageIds = new Set(entities.messageIdsByThread[threadId] ?? [])
  const omit = <T,>(rec: Record<Id, T>): Record<Id, T> => {
    const rest = { ...rec }
    delete rest[threadId]
    return rest
  }
  return {
    ...entities,
    threads: omit(entities.threads),
    participantsByThread: omit(entities.participantsByThread),
    contextsByThread: omit(entities.contextsByThread),
    chatConfigs: omit(entities.chatConfigs),
    readsByThread: omit(entities.readsByThread),
    messageIdsByThread: omit(entities.messageIdsByThread),
    messages: Object.fromEntries(
      Object.entries(entities.messages).filter(([id, m]) => !messageIds.has(id) && m.threadId !== threadId),
    ),
  }
}

function applyTransfer(entities: Entities, op: Op<'thread.transfer'>): Entities {
  const current = entities.participantsByThread[op.entityId] ?? []
  return {
    ...entities,
    participantsByThread: {
      ...entities.participantsByThread,
      [op.entityId]: current.map((p) =>
        p.actorId === op.payload.actorId
          ? { ...p, role: 'owner' as const }
          : p.actorId === op.actorId
            ? { ...p, role: 'watcher' as const }
            : p,
      ),
    },
  }
}

function applyContext(
  entities: Entities,
  op: Op<'thread.context.add' | 'thread.context.remove'>,
): Entities {
  const current = entities.contextsByThread[op.entityId] ?? []
  const { kind, value } = op.payload
  const next =
    op.op === 'thread.context.add'
      ? current.some((c) => c.kind === kind && c.value === value)
        ? current
        : [...current, { threadId: op.entityId, kind, value }]
      : current.filter((c) => !(c.kind === kind && c.value === value))
  if (next === current) return entities
  return { ...entities, contextsByThread: { ...entities.contextsByThread, [op.entityId]: next } }
}

function applyChatConfig(entities: Entities, op: Op<'thread.config.update'>): Entities {
  const current = entities.chatConfigs[op.entityId]
  if (!current) return entities
  return {
    ...entities,
    chatConfigs: { ...entities.chatConfigs, [op.entityId]: { ...current, ...op.payload } },
  }
}

function applyThreadRead(entities: Entities, op: Op<'thread.read'>): Entities {
  const current = entities.readsByThread[op.entityId] ?? []
  const others = current.filter((r) => r.userId !== op.actorId)
  return {
    ...entities,
    readsByThread: {
      ...entities.readsByThread,
      [op.entityId]: [
        ...others,
        { threadId: op.entityId, userId: op.actorId, lastReadAt: op.payload.lastReadAt },
      ],
    },
  }
}

function applyMessageCreate(entities: Entities, op: Op<'message.create'>): Entities {
  const { threadId } = op.payload
  if (!entities.threads[threadId]) return entities
  const message: Message = {
    id: op.entityId,
    threadId,
    authorId: op.actorId,
    authorKind: op.payload.authorKind ?? op.actorKind,
    body: op.payload.body,
    createdAt: op.at,
    anchor: op.payload.anchor ?? null,
  }
  const ids = entities.messageIdsByThread[threadId] ?? []
  if (ids.includes(message.id)) return entities

  // Late-arriving messages are inserted in timestamp order so a slow device's write does
  // not appear out of sequence for everyone else.
  const existing = ids.map((id) => entities.messages[id]).filter(Boolean)
  const insertAt = existing.findIndex((m) => m.createdAt > message.createdAt)
  const nextIds =
    insertAt === -1 ? [...ids, message.id] : [...ids.slice(0, insertAt), message.id, ...ids.slice(insertAt)]

  const thread = entities.threads[threadId]
  const threads =
    thread.kind === 'chat' && !thread.title
      ? { ...entities.threads, [threadId]: { ...thread, title: titleFrom(op.payload.body) } }
      : entities.threads

  return {
    ...entities,
    threads,
    messages: { ...entities.messages, [message.id]: message },
    messageIdsByThread: { ...entities.messageIdsByThread, [threadId]: nextIds },
  }
}

function applyMessageUpdate(entities: Entities, op: Op<'message.update'>): Entities {
  const message = entities.messages[op.entityId]
  if (!message) return entities
  return {
    ...entities,
    messages: {
      ...entities.messages,
      [message.id]: { ...message, body: op.payload.body, editedAt: op.at },
    },
  }
}

function isOpenPr(pr: PullRequest): boolean {
  return pr.state === 'open' || pr.state === 'draft'
}

function nextPrNumber(entities: Entities): number {
  return Object.values(entities.pullRequests).reduce((max, p) => Math.max(max, p.number), 0) + 1
}

function applyPrCreate(entities: Entities, op: Op<'pr.create'>): Entities {
  if (entities.pullRequests[op.entityId]) return entities
  const p = op.payload
  const pr: PullRequest = {
    id: op.entityId,
    workspaceId: entities.workspace.id,
    number: nextPrNumber(entities),
    title: p.title.trim(),
    state: p.draft ? 'draft' : 'open',
    authorId: op.actorId,
    taskId: p.taskId,
    branch: p.branch.trim(),
    base: p.base.trim(),
    headSha: p.headSha,
    createdAt: op.at,
    updatedAt: op.at,
  }
  return { ...entities, pullRequests: { ...entities.pullRequests, [pr.id]: pr } }
}

function applyPrUpdate(entities: Entities, op: Op<'pr.update'>): Entities {
  const pr = entities.pullRequests[op.entityId]
  if (!pr) return entities
  const next: PullRequest = {
    ...pr,
    ...(op.payload.title !== undefined ? { title: op.payload.title.trim() } : {}),
    ...(op.payload.state ? { state: op.payload.state } : {}),
    updatedAt: op.at,
  }
  return { ...entities, pullRequests: { ...entities.pullRequests, [pr.id]: next } }
}

/** A push moves the head of the branch's open pull request, like the server does. */
function applyGitPush(entities: Entities, op: Op<'git.push'>): Entities {
  const { branch, headSha } = op.payload
  let changed = false
  const pullRequests = { ...entities.pullRequests }
  for (const pr of Object.values(entities.pullRequests)) {
    if (pr.branch === branch && isOpenPr(pr) && pr.headSha !== headSha) {
      pullRequests[pr.id] = { ...pr, headSha, updatedAt: op.at }
      changed = true
    }
  }
  return changed ? { ...entities, pullRequests } : entities
}

function applyReviewDecide(entities: Entities, op: Op<'review.decide'>): Entities {
  if (entities.reviewDecisions.some((d) => d.id === op.entityId)) return entities
  return {
    ...entities,
    reviewDecisions: [
      {
        id: op.entityId,
        workspaceId: entities.workspace.id,
        prId: op.payload.prId,
        filePath: null,
        commitSha: op.payload.commitSha,
        decision: op.payload.decision,
        actorId: op.actorId,
        note: op.payload.note?.trim() || null,
        createdAt: op.at,
      },
      ...entities.reviewDecisions,
    ],
  }
}

export function titleFrom(body: string): string {
  const text = body.trim()
  if (!text) return 'New Chat'
  return text.length > 28 ? `${text.slice(0, 28)}…` : text
}

/** Applies one op. Callers are responsible for skipping ops already applied. */
export function applyOp(entities: Entities, op: AnyOp): Entities {
  let next = entities
  switch (op.op) {
    case 'task.create':
      next = applyTaskCreate(next, op as Op<'task.create'>)
      break
    case 'task.update':
      next = applyTaskUpdate(next, op as Op<'task.update'>)
      break
    case 'task.assign':
      next = applyTaskAssign(next, op as Op<'task.assign'>)
      break
    case 'task.unassign':
      next = applyTaskUnassign(next, op as Op<'task.unassign'>)
      break
    case 'task.file.add':
    case 'task.file.remove':
      next = applyTaskFile(next, op as Op<'task.file.add'>)
      break
    case 'task.label.add':
    case 'task.label.remove':
      next = applyTaskLabel(next, op as Op<'task.label.add'>)
      break
    case 'label.create':
      next = applyLabelCreate(next, op as Op<'label.create'>)
      break
    case 'label.update':
      next = applyLabelUpdate(next, op as Op<'label.update'>)
      break
    case 'label.delete':
      next = applyLabelDelete(next, op as Op<'label.delete'>)
      break
    case 'checklist.add':
      next = applyChecklistAdd(next, op as Op<'checklist.add'>)
      break
    case 'checklist.update':
      next = applyChecklistUpdate(next, op as Op<'checklist.update'>)
      break
    case 'checklist.remove':
      next = applyChecklistRemove(next, op as Op<'checklist.remove'>)
      break
    case 'thread.create':
      next = applyThreadCreate(next, op as Op<'thread.create'>)
      break
    case 'thread.update':
      next = applyThreadUpdate(next, op as Op<'thread.update'>)
      break
    case 'thread.participant.add':
    case 'thread.participant.remove':
      next = applyParticipant(next, op as Op<'thread.participant.add'>)
      break
    case 'thread.context.add':
    case 'thread.context.remove':
      next = applyContext(next, op as Op<'thread.context.add'>)
      break
    case 'thread.config.update':
      next = applyChatConfig(next, op as Op<'thread.config.update'>)
      break
    case 'thread.read':
      next = applyThreadRead(next, op as Op<'thread.read'>)
      break
    case 'thread.transfer':
      next = applyTransfer(next, op as Op<'thread.transfer'>)
      break
    case 'thread.delete':
      next = dropThread(next, op.entityId)
      break
    case 'message.create':
      next = applyMessageCreate(next, op as Op<'message.create'>)
      break
    case 'message.update':
      next = applyMessageUpdate(next, op as Op<'message.update'>)
      break
    case 'pr.create':
      next = applyPrCreate(next, op as Op<'pr.create'>)
      break
    case 'pr.update':
      next = applyPrUpdate(next, op as Op<'pr.update'>)
      break
    case 'review.decide':
      next = applyReviewDecide(next, op as Op<'review.decide'>)
      break
    case 'git.push':
      next = applyGitPush(next, op as Op<'git.push'>)
      break
    default:
      // Agent-run ops are accepted by the schema but have no UI surface until phase 6.
      return entities
  }
  return withEvent(next, op)
}

export function applyOps(entities: Entities, ops: AnyOp[]): Entities {
  return ops.reduce(applyOp, entities)
}

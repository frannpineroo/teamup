/**
 * Projects the normalized `Entities` (plus presence) into the flattened view models in
 * `src/types.ts` that the views read: `Workspace`, `Member`, `Task`, `ChatSession` and
 * `ProjectFile` are derived, on every render, from the same normalized store that the wire
 * protocol carries.
 */

import type { GitFileNode } from '../client/types'
import type { Entities, Id, PrState, Presence } from '../domain/types'
import { canSeeThread, viewerFor, type Viewer } from '../domain/visibility'
import type {
  ActivityEvent,
  Change,
  Channel,
  ChatSession,
  FileNode,
  Integration,
  Member,
  Message,
  ProjectFile,
  Label,
  PullRequest,
  ReviewVerdict,
  Task,
  TestResult,
  Unread,
  UnreadIndex,
  Workspace,
} from '../types'

/** Local, unsynced UI state for a control the op vocabulary does not cover yet (pause/stop
 * an agent is `agent.run.*`, phase 6). Lost on refresh on purpose: it is cosmetic, not data. */

/** Loaded on demand through `GitPort`, keyed by path. Empty until a file is opened. */
export type GitFileEntry =
  | { status: 'loading' }
  | { status: 'ready'; content: string; diff?: ProjectFile['diff']; deleted?: boolean }
  | { status: 'error'; message: string }

export type GitFileCache = Record<string, GitFileEntry>

export type GitCache = {
  tree: GitFileNode | null
  files: GitFileCache
}

const EMPTY_TREE: FileNode = { name: '', path: '', kind: 'dir', children: [] }

function toActivityEvent(e: Entities['events'][number]): ActivityEvent {
  return { id: e.id, at: e.createdAt, actorId: e.actorId, text: e.text, taskId: e.taskId ?? undefined, file: e.filePath ?? undefined }
}

function toMessage(m: Entities['messages'][Id]): Message {
  return { id: m.id, authorId: m.authorId, body: m.body, at: m.createdAt, ...(m.anchor ? { anchor: m.anchor } : {}) }
}

const isOpenState = (s: PrState) => s === 'open' || s === 'draft'

/** The pull request a task shows: its open or draft one, else its newest. */
export function currentPrOf<T extends { state: PrState; number: number }>(prs: T[]): T | undefined {
  return prs.find((p) => isOpenState(p.state)) ?? [...prs].sort((a, b) => b.number - a.number)[0]
}

/** Open, not mine, and I have no decision on its current head. */
export function needsReview(pr: PullRequest, viewerId: Id): boolean {
  return pr.state === 'open' && pr.authorId !== viewerId && !pr.verdicts.some((v) => v.actorId === viewerId && !v.stale)
}

export function needsReviewCount(prs: PullRequest[], viewerId: string): number {
  return prs.filter((pr) => needsReview(pr, viewerId)).length
}

function buildPullRequest(entities: Entities, pr: Entities['pullRequests'][Id]): PullRequest {
  const latest = new Map<Id, ReviewVerdict>()
  for (const d of entities.reviewDecisions) {
    // Newest first: the first one per reviewer is the one that counts.
    if (d.prId !== pr.id || latest.has(d.actorId)) continue
    latest.set(d.actorId, {
      actorId: d.actorId,
      decision: d.decision,
      ...(d.note ? { note: d.note } : {}),
      commitSha: d.commitSha,
      at: d.createdAt,
      stale: d.commitSha !== pr.headSha,
    })
  }
  const messageIds = pr.taskId ? (entities.messageIdsByThread[taskThreadId(pr.taskId)] ?? []) : []
  return {
    id: pr.id,
    number: pr.number,
    title: pr.title,
    state: pr.state,
    authorId: pr.authorId,
    ...(pr.taskId ? { taskId: pr.taskId } : {}),
    branch: pr.branch,
    base: pr.base,
    headSha: pr.headSha,
    updatedAt: pr.updatedAt,
    verdicts: [...latest.values()],
    comments: messageIds.filter((id) => entities.messages[id]?.anchor).length,
  }
}

function threadMessages(entities: Entities, threadId: Id | undefined): Message[] {
  if (!threadId) return []
  return (entities.messageIdsByThread[threadId] ?? [])
    .map((id) => entities.messages[id])
    .filter(Boolean)
    .map(toMessage)
}

function projectThreadId(entities: Entities): Id | undefined {
  return Object.values(entities.threads).find((t) => t.kind === 'project')?.id
}

export function taskThreadId(taskId: Id): Id {
  return `thread-task-${taskId}`
}

export function fileThreadId(path: string): Id {
  return `thread-file-${path}`
}

function memberBase(
  presence: Presence | undefined,
): Pick<Member, 'state' | 'activity' | 'progress' | 'currentTaskId' | 'worktrees' | 'files'> {
  return {
    state: presence?.state ?? 'offline',
    activity: presence?.activity ?? '',
    progress: presence?.progress ?? undefined,
    currentTaskId: presence?.currentTaskId ?? undefined,
    worktrees: presence?.worktrees,
    files: presence?.filePath ? [presence.filePath] : undefined,
  }
}

export function buildMembers(entities: Entities, presence: Record<Id, Presence>): Member[] {
  const users = entities.workspaceMemberIds
    .map((id) => entities.users[id])
    .filter(Boolean)
    .map((u): Member => ({
      id: u.id,
      kind: 'human',
      name: u.name,
      initials: u.initials,
      title: u.title ?? undefined,
      ...memberBase(presence[u.id]),
    }))

  const agents = Object.values(entities.agents).map((a): Member => ({
    id: a.id,
    kind: 'agent',
    name: a.name,
    initials: a.initials,
    provider: a.provider,
    model: a.model,
    label: a.label ?? undefined,
    ...memberBase(presence[a.id]),
  }))

  return [...users, ...agents]
}

/** Per-task lookups `buildWorkspace` precomputes once so `buildTask` does not scan every PR
 * and every event for every task. Omitted, `buildTask` falls back to the scans. */
type TaskLookups = {
  pr: Entities['pullRequests'][Id] | undefined
  events: Entities['events']
}

export function buildTask(entities: Entities, taskId: Id, lookups?: TaskLookups): Task | undefined {
  const task = entities.tasks[taskId]
  if (!task) return undefined
  const threadId = taskThreadId(task.id)
  const pr = lookups ? lookups.pr : currentPrOf(Object.values(entities.pullRequests).filter((p) => p.taskId === task.id))
  const taskEvents = lookups ? lookups.events : entities.events.filter((e) => e.taskId === task.id)
  const checklist = (entities.checklistByTask[task.id] ?? [])
    .map((id) => entities.checklistItems[id])
    .filter(Boolean)
    .map((item) => ({ id: item.id, text: item.text, done: item.done }))

  return {
    id: task.id,
    seq: task.seq,
    title: task.title,
    description: task.description,
    status: task.status,
    progress: task.progress,
    participantIds: (entities.assigneesByTask[task.id] ?? []).map((a) => a.actorId),
    branch: task.branch ?? undefined,
    priority: task.priority ?? 'none',
    dueDate: task.dueDate ?? undefined,
    labelIds: entities.labelsByTask[task.id] ?? [],
    updatedAt: task.updatedAt,
    files: entities.filesByTask[task.id] ?? [],
    pr: pr ? { id: pr.id, number: pr.number, state: pr.state } : undefined,
    checklist,
    conversation: threadMessages(entities, threadId),
    activity: taskEvents.map(toActivityEvent),
    changes: (entities.changesByTask[task.id] ?? []).map((c): Change => ({
      file: c.filePath,
      summary: c.summary,
      additions: c.additions,
      deletions: c.deletions,
    })),
    tests: (entities.testsByTask[task.id] ?? []).map((t): TestResult => ({ name: t.name, status: t.status })),
  }
}

/** Chat threads the viewer is allowed to see, in creation order — same rule the server
 * applies to a snapshot (`canSeeThread`), so a device never renders a chat it would be
 * refused on write. */
export function visibleChatIds(entities: Entities, viewer: Viewer, hiddenIds: ReadonlySet<Id>): Id[] {
  return Object.values(entities.threads)
    .filter((t) => t.kind === 'chat' && !hiddenIds.has(t.id))
    .filter((t) => canSeeThread(entities, t, viewer))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((t) => t.id)
}

export function buildChat(entities: Entities, threadId: Id, viewerId: Id): ChatSession | undefined {
  const thread = entities.threads[threadId]
  if (!thread || thread.kind !== 'chat') return undefined
  const participants = entities.participantsByThread[threadId] ?? []
  const others = participants
    .filter((p) => p.actorId !== viewerId)
    .map((p) => entities.users[p.actorId]?.name ?? entities.agents[p.actorId]?.name)
    .filter((name): name is string => Boolean(name))

  return {
    id: thread.id,
    title: thread.title ?? (others.length > 0 ? others.join(', ') : 'New Chat'),
    messages: threadMessages(entities, threadId),
    participantIds: participants.map((p) => p.actorId),
    isGroup: isGroupThread(thread),
  }
}

const NO_UNREAD: Unread = { count: 0, mentioned: false }

function addUnread(a: Unread | undefined, b: Unread): Unread {
  return { count: (a?.count ?? 0) + b.count, mentioned: Boolean(a?.mentioned) || b.mentioned }
}

/** Unread state for `threadIds` from `viewerId`'s point of view: other people's messages
 * newer than the viewer's `lastReadAt` in that thread. One-to-one chats are also summed per
 * teammate, so Team can badge a person. */
export function buildUnread(
  entities: Entities,
  threadIds: Id[],
  viewerId: Id,
  mentions: (body: string, userId: Id) => boolean,
): UnreadIndex {
  const byThread: Record<Id, Unread> = {}
  const byMember: Record<Id, Unread> = {}
  let total = NO_UNREAD
  for (const threadId of threadIds) {
    const thread = entities.threads[threadId]
    if (!thread) continue
    // Instants, not strings: the server trims trailing zeros (`.1Z` vs `.123Z`).
    const lastRead = Date.parse((entities.readsByThread[threadId] ?? []).find((r) => r.userId === viewerId)?.lastReadAt ?? '') || 0
    let unread = NO_UNREAD
    for (const id of entities.messageIdsByThread[threadId] ?? []) {
      const m = entities.messages[id]
      if (!m || m.authorId === viewerId || Date.parse(m.createdAt) <= lastRead) continue
      unread = { count: unread.count + 1, mentioned: unread.mentioned || mentions(m.body, viewerId) }
    }
    byThread[threadId] = unread
    if (unread.count === 0) continue
    total = addUnread(total, unread)
    if (thread.kind === 'chat' && !isGroupThread(thread)) {
      const other = (entities.participantsByThread[threadId] ?? []).find((p) => p.actorId !== viewerId)
      if (other) byMember[other.actorId] = addUnread(byMember[other.actorId], unread)
    }
  }
  return { byThread, byMember, total }
}

/** Mirrors `domain.GeneralThreadID` on the server (shared/entities.md, threads). */
export function generalThreadId(workspaceId: Id): Id {
  return `thread-general-${workspaceId}`
}

/** A chat thread with a title is a group; without one it is a one-to-one chat. */
export function isGroupThread(thread: Entities['threads'][Id]): boolean {
  return thread.kind === 'chat' && Boolean(thread.title?.trim())
}

/** General first, then the viewer's groups oldest first. Never agents, never 1:1 chats. */
export function buildChannels(entities: Entities, viewer: Viewer): Channel[] {
  const channels: Channel[] = []
  const general = entities.threads[generalThreadId(entities.workspace.id)]
  if (general && canSeeThread(entities, general, viewer)) {
    channels.push({
      id: general.id,
      kind: 'general',
      title: general.title ?? 'General',
      participantIds: entities.workspaceMemberIds.filter((id) => entities.users[id]),
      ownerIds: [],
      messages: threadMessages(entities, general.id),
    })
  }
  const groups = Object.values(entities.threads)
    .filter((t) => isGroupThread(t) && canSeeThread(entities, t, viewer))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  for (const t of groups) {
    const people = (entities.participantsByThread[t.id] ?? []).filter((p) => p.actorKind === 'user')
    channels.push({
      id: t.id,
      kind: 'group',
      title: t.title!.trim(),
      participantIds: people.map((p) => p.actorId),
      ownerIds: people.filter((p) => p.role === 'owner').map((p) => p.actorId),
      messages: threadMessages(entities, t.id),
    })
  }
  return channels
}

/** True when `participantIds` are exactly `a` and `b`: a one-to-one chat, not a group. */
export function isDirectBetween(participantIds: Id[], a: Id, b: Id): boolean {
  return participantIds.length === 2 && participantIds.includes(a) && participantIds.includes(b)
}

/** The one-to-one conversation: the chat thread whose participants are exactly the viewer
 * and `memberId`. A group chat that includes both is not it. */
export function directThreadId(entities: Entities, viewerId: Id, memberId: Id): Id | undefined {
  return Object.values(entities.threads)
    .filter((t) => t.kind === 'chat' && !isGroupThread(t))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .find((t) => isDirectBetween((entities.participantsByThread[t.id] ?? []).map((p) => p.actorId), viewerId, memberId))?.id
}

/** `usedByTaskIds` / `modifierId` / `pr` / `agentNote` are product-level annotations the
 * raw git tree does not carry; they are derived from the normalized store. */
export function buildProjectFile(
  entities: Entities,
  presence: Record<Id, Presence>,
  path: string,
  git: Extract<GitFileEntry, { status: 'ready' }>,
): ProjectFile {
  const usedByTaskIds = Object.entries(entities.filesByTask)
    .filter(([, paths]) => paths.includes(path))
    .map(([taskId]) => taskId)

  const modifier = Object.values(presence).find((p) => p.filePath === path)

  const prTaskId = usedByTaskIds[0]
  const pr = prTaskId ? Object.values(entities.pullRequests).find((p) => p.taskId === prTaskId) : undefined

  const activity = entities.events
    .filter((e) => e.filePath === path)
    .slice()
    .reverse()
    .map((e) => e.text)

  const noteThread = entities.threads[fileThreadId(path)]
  const noteMessages = noteThread ? threadMessages(entities, noteThread.id) : []
  const lastAgentNote = [...noteMessages]
    .reverse()
    .map((m) => ({ message: m, actorKind: entities.agents[m.authorId] ? 'agent' : 'user' }))
    .find((m) => m.actorKind === 'agent')

  return {
    path,
    content: git.content,
    usedByTaskIds,
    modifierId: modifier?.actorId,
    pr: pr?.number,
    activity,
    diff: git.diff,
    deleted: git.deleted,
    agentNote: lastAgentNote ? { agentId: lastAgentNote.message.authorId, text: lastAgentNote.message.body } : undefined,
  }
}

function buildFileContents(
  entities: Entities,
  presence: Record<Id, Presence>,
  cache: GitFileCache,
): Record<string, ProjectFile> {
  return Object.fromEntries(
    Object.entries(cache)
      .filter((entry): entry is [string, Extract<GitFileEntry, { status: 'ready' }>] => entry[1].status === 'ready')
      .map(([path, git]) => [path, buildProjectFile(entities, presence, path, git)]),
  )
}

/** Read-only lookups over one built `Workspace`, so a view resolves an id in O(1) instead of
 * scanning `workspace.members` / `workspace.tasks` once per row. */
export type WorkspaceIndex = {
  membersById: ReadonlyMap<Id, Member>
  tasksById: ReadonlyMap<Id, Task>
  labelsById: ReadonlyMap<Id, Label>
  prsByTaskId: ReadonlyMap<Id, PullRequest>
  prsById: ReadonlyMap<Id, PullRequest>
}

type TaskMemo = { inputs: readonly unknown[]; task: Task }

function sameRefs(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/** Every normalized slice `buildTask` reads for one task. If each is reference-equal to the
 * previous build, the previous `Task` view model is still correct (`applyOps` never mutates
 * an entity it does not change). */
function taskInputs(entities: Entities, task: Entities['tasks'][Id], lookups: TaskLookups): unknown[] {
  const checklistIds = entities.checklistByTask[task.id] ?? []
  const messageIds = entities.messageIdsByThread[taskThreadId(task.id)] ?? []
  return [
    task,
    entities.assigneesByTask[task.id],
    entities.labelsByTask[task.id],
    entities.filesByTask[task.id],
    entities.changesByTask[task.id],
    entities.testsByTask[task.id],
    lookups.pr,
    checklistIds.length,
    ...checklistIds.map((id) => entities.checklistItems[id]),
    messageIds.length,
    ...messageIds.map((id) => entities.messages[id]),
    ...lookups.events,
  ]
}

/** Each task's current pull request (`currentPrOf`). */
function currentPrByTask<T extends { taskId?: Id | null; state: PrState; number: number }>(prs: T[]): Map<Id, T> {
  const byTask = new Map<Id, T[]>()
  for (const p of prs) {
    if (!p.taskId) continue
    const list = byTask.get(p.taskId)
    if (list) list.push(p)
    else byTask.set(p.taskId, [p])
  }
  const out = new Map<Id, T>()
  for (const [taskId, list] of byTask) {
    const pr = currentPrOf(list)
    if (pr) out.set(taskId, pr)
  }
  return out
}

/** A `buildWorkspace` that remembers the last `Task` it built per task id, so an op on one
 * task, or a presence tick, does not rebuild the view model of the rest. */
export function createWorkspaceBuilder() {
  const memo = new Map<Id, TaskMemo>()
  let lastTasks: Task[] = []

  return function build(
    entities: Entities,
    presence: Record<Id, Presence>,
    git: GitCache,
  ): { workspace: Workspace; index: WorkspaceIndex } {
    const prByTaskId = currentPrByTask(Object.values(entities.pullRequests))
    const eventsByTaskId = new Map<Id, Entities['events']>()
    for (const e of entities.events) {
      if (!e.taskId) continue
      const list = eventsByTaskId.get(e.taskId)
      if (list) list.push(e)
      else eventsByTaskId.set(e.taskId, [e])
    }

    const seen = new Set<Id>()
    const built: Task[] = []
    for (const id of entities.taskOrder) {
      const entity = entities.tasks[id]
      if (!entity) continue
      seen.add(id)
      const lookups: TaskLookups = { pr: prByTaskId.get(id), events: eventsByTaskId.get(id) ?? [] }
      const inputs = taskInputs(entities, entity, lookups)
      const hit = memo.get(id)
      if (hit && sameRefs(hit.inputs, inputs)) {
        built.push(hit.task)
        continue
      }
      const task = buildTask(entities, id, lookups)
      if (!task) continue
      memo.set(id, { inputs, task })
      built.push(task)
    }
    for (const id of memo.keys()) if (!seen.has(id)) memo.delete(id)
    const tasks = sameRefs(lastTasks, built) ? lastTasks : built
    lastTasks = tasks

    const members = buildMembers(entities, presence)
    const labels = entities.labelOrder
      .map((id) => entities.labels[id])
      .filter(Boolean)
      .map((l): Label => ({ id: l.id, name: l.name, color: l.color }))
    const pullRequests = Object.values(entities.pullRequests)
      .map((p) => buildPullRequest(entities, p))
      .sort((a, b) => b.number - a.number)
    const prsByTaskId = currentPrByTask(pullRequests)

    const workspace: Workspace = {
      id: entities.workspace.id,
      name: entities.workspace.name,
      repo: entities.workspace.repoUrl ?? '',
      branch: entities.workspace.defaultBranch,
      members,
      tasks,
      labels,
      files: (git.tree as FileNode | null) ?? EMPTY_TREE,
      fileContents: buildFileContents(entities, presence, git.files),
      events: entities.events.map(toActivityEvent),
      projectThread: threadMessages(entities, projectThreadId(entities)),
      pullRequests,
      integrations: entities.integrations.map((i): Integration => ({ id: i.id, name: i.name, detail: i.detail ?? '' })),
      license: { kind: entities.org.licenseKind },
    }
    const index: WorkspaceIndex = {
      membersById: new Map(members.map((m) => [m.id, m])),
      tasksById: new Map(tasks.map((t) => [t.id, t])),
      labelsById: new Map(labels.map((l) => [l.id, l])),
      prsByTaskId,
      prsById: new Map(pullRequests.map((p) => [p.id, p])),
    }
    return { workspace, index }
  }
}

/** One-shot build with no memory between calls. */
export function buildWorkspace(entities: Entities, presence: Record<Id, Presence>, git: GitCache): Workspace {
  return createWorkspaceBuilder()(entities, presence, git).workspace
}

export { viewerFor }
export type { Viewer }

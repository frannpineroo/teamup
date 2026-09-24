/**
 * Projects the normalized `Entities` (plus presence and a couple of local, unsynced
 * overrides) into the flattened view models in `src/types.ts` that the views were written
 * against.
 *
 * This is the seam that let phase 0 swap the data source under the UI without rewriting
 * every view: `Workspace`, `Member`, `Task`, `ChatSession` and `ProjectFile` all used to be
 * hand-authored fixtures; now they are derived, on every render, from the same normalized
 * store that the wire protocol carries. Nothing in `src/views` or `src/components` changed
 * for this — they still read `workspace.tasks`, `workspace.members`, etc.
 */

import type { GitFileNode } from '../client/types'
import type { Entities, Id, Presence } from '../domain/types'
import { canSeeThread, viewerFor, type Viewer } from '../domain/visibility'
import type {
  ActivityEvent,
  Change,
  ChatSession,
  FileNode,
  Integration,
  Member,
  MemberState,
  Message,
  ProjectFile,
  PullRequest,
  Task,
  TestResult,
  Workspace,
} from '../types'

/** Local, unsynced UI state for a control the op vocabulary does not cover yet (pause/stop
 * an agent is `agent.run.*`, phase 6). Lost on refresh on purpose: it is cosmetic, not data. */
export type PresenceOverride = { state?: MemberState; activity?: string }
export type PresenceOverrides = Record<Id, PresenceOverride>

/** Loaded on demand through `GitPort`, keyed by path. Empty until a file is opened. */
export type GitFileEntry =
  | { status: 'loading' }
  | { status: 'ready'; content: string; diff?: ProjectFile['diff'] }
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
  return { id: m.id, authorId: m.authorId, body: m.body, at: m.createdAt }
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
  override: PresenceOverride | undefined,
): Pick<Member, 'state' | 'activity' | 'progress' | 'currentTaskId' | 'files'> {
  return {
    state: override?.state ?? presence?.state ?? 'offline',
    activity: override?.activity ?? presence?.activity ?? '',
    progress: presence?.progress ?? undefined,
    currentTaskId: presence?.currentTaskId ?? undefined,
    files: presence?.filePath ? [presence.filePath] : undefined,
  }
}

export function buildMembers(entities: Entities, presence: Record<Id, Presence>, overrides: PresenceOverrides): Member[] {
  const users = entities.workspaceMemberIds
    .map((id) => entities.users[id])
    .filter(Boolean)
    .map((u): Member => ({
      id: u.id,
      kind: 'human',
      name: u.name,
      initials: u.initials,
      title: u.title ?? undefined,
      ...memberBase(presence[u.id], overrides[u.id]),
    }))

  const agents = Object.values(entities.agents).map((a): Member => ({
    id: a.id,
    kind: 'agent',
    name: a.name,
    initials: a.initials,
    provider: a.provider,
    model: a.model,
    label: a.label ?? undefined,
    ...memberBase(presence[a.id], overrides[a.id]),
  }))

  return [...users, ...agents]
}

export function buildTask(entities: Entities, taskId: Id): Task | undefined {
  const task = entities.tasks[taskId]
  if (!task) return undefined
  const threadId = taskThreadId(task.id)
  const pr = Object.values(entities.pullRequests).find((p) => p.taskId === task.id)
  const checklist = (entities.checklistByTask[task.id] ?? [])
    .map((id) => entities.checklistItems[id])
    .filter(Boolean)
    .map((item) => ({ id: item.id, text: item.text, done: item.done }))

  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    progress: task.progress,
    participantIds: (entities.assigneesByTask[task.id] ?? []).map((a) => a.actorId),
    branch: task.branch ?? undefined,
    files: entities.filesByTask[task.id] ?? [],
    pr: pr ? toLegacyPr(pr) : undefined,
    checklist,
    conversation: threadMessages(entities, threadId),
    activity: entities.events.filter((e) => e.taskId === task.id).map(toActivityEvent),
    changes: (entities.changesByTask[task.id] ?? []).map((c): Change => ({
      file: c.filePath,
      summary: c.summary,
      additions: c.additions,
      deletions: c.deletions,
    })),
    tests: (entities.testsByTask[task.id] ?? []).map((t): TestResult => ({ name: t.name, status: t.status })),
  }
}

function toLegacyPr(p: Entities['pullRequests'][Id]): PullRequest {
  return { number: p.number, title: p.title, state: p.state, authorId: p.authorId, taskId: p.taskId ?? undefined }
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
  }
}

/** True when `participantIds` are exactly `a` and `b`: a one-to-one chat, not a group. */
export function isDirectBetween(participantIds: Id[], a: Id, b: Id): boolean {
  return participantIds.length === 2 && participantIds.includes(a) && participantIds.includes(b)
}

/** The one-to-one conversation: the chat thread whose participants are exactly the viewer
 * and `memberId`. A group chat that includes both is not it. */
export function directThreadId(entities: Entities, viewerId: Id, memberId: Id): Id | undefined {
  return Object.values(entities.threads)
    .filter((t) => t.kind === 'chat')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .find((t) => isDirectBetween((entities.participantsByThread[t.id] ?? []).map((p) => p.actorId), viewerId, memberId))?.id
}

/** `usedByTaskIds` / `modifierId` / `pr` / `agentNote` are product-level annotations the
 * raw git tree does not carry; they are derived from the normalized store so the Project
 * view keeps working exactly as before, just sourced from real data instead of a fixture. */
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

export function buildWorkspace(
  entities: Entities,
  presence: Record<Id, Presence>,
  overrides: PresenceOverrides,
  git: GitCache,
): Workspace {
  return {
    id: entities.workspace.id,
    name: entities.workspace.name,
    repo: entities.workspace.repoUrl ?? '',
    branch: entities.workspace.defaultBranch,
    members: buildMembers(entities, presence, overrides),
    tasks: entities.taskOrder.map((id) => buildTask(entities, id)).filter((t): t is Task => Boolean(t)),
    files: (git.tree as FileNode | null) ?? EMPTY_TREE,
    fileContents: buildFileContents(entities, presence, git.files),
    events: entities.events.map(toActivityEvent),
    projectThread: threadMessages(entities, projectThreadId(entities)),
    pullRequests: Object.values(entities.pullRequests).map(toLegacyPr),
    integrations: entities.integrations.map((i): Integration => ({ id: i.id, name: i.name, detail: i.detail ?? '' })),
    license: { kind: entities.org.licenseKind },
  }
}

export { viewerFor }
export type { Viewer }

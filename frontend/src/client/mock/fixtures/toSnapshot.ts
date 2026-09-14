/**
 * Converts the prototype fixture into a normalized snapshot, exactly as the real server
 * would serve it. Doing the conversion in code rather than by hand keeps the fixture's
 * content intact and makes the mapping itself testable.
 *
 * Three collapses happen here, and they are the whole point of the entity work:
 *   - `Member` splits into `User` / `Agent` / `Presence`
 *   - four parallel message systems collapse into `threads` + `messages`
 *   - per-task `activity[]` arrays merge into the single `events` feed
 */

import type { SnapshotDTO } from '../../types'
import type {
  ActorKind,
  Agent,
  ChatConfig,
  ChecklistItem,
  Integration,
  Message,
  OrgMembership,
  OrgRole,
  Presence,
  PullRequest,
  Task,
  TaskAssignee,
  TaskChange,
  TaskFile,
  TaskTest,
  Thread,
  ThreadContext,
  ThreadParticipant,
  User,
  WorkEvent,
} from '../../../domain/types'
import { seedChats, workspaceSeed } from './seedData'

export const MOCK_ORG_ID = 'org-fintech'
export const MOCK_WORKSPACE_ID = 'fintech-payments'
export const MOCK_DEFAULT_USER_ID = 'francisco'

/** Org roles the fixture users get, chosen so the visibility rule has something to bite on. */
const ORG_ROLES: Record<string, OrgRole> = {
  francisco: 'owner',
  sofia: 'admin',
  martin: 'member',
}

export function projectThreadId(): string {
  return `thread-project-${MOCK_WORKSPACE_ID}`
}

export function taskThreadId(taskId: string): string {
  return `thread-task-${taskId}`
}

export function fileThreadId(path: string): string {
  return `thread-file-${path}`
}

function kindOf(actorId: string, agents: Agent[]): ActorKind {
  return agents.some((a) => a.id === actorId) ? 'agent' : 'user'
}

export function buildMockSnapshot(): SnapshotDTO {
  const ws = workspaceSeed
  const humans = ws.members.filter((m) => m.kind === 'human')
  const bots = ws.members.filter((m) => m.kind === 'agent')

  const users: User[] = humans.map((m) => ({
    id: m.id,
    email: `${m.id}@teamup.dev`,
    name: m.name,
    initials: m.initials,
    title: m.title ?? null,
    avatarUrl: null,
  }))

  const agents: Agent[] = bots.map((m) => ({
    id: m.id,
    orgId: MOCK_ORG_ID,
    name: m.name,
    initials: m.initials,
    provider: m.provider ?? m.name,
    model: m.model ?? '',
    label: m.label ?? null,
    systemPrompt: null,
  }))

  const orgMemberships: OrgMembership[] = users.map((u) => ({
    orgId: MOCK_ORG_ID,
    userId: u.id,
    role: ORG_ROLES[u.id] ?? 'member',
  }))

  const tasks: Task[] = []
  const taskAssignees: TaskAssignee[] = []
  const checklistItems: ChecklistItem[] = []
  const taskFiles: TaskFile[] = []
  const taskChanges: TaskChange[] = []
  const taskTests: TaskTest[] = []
  const threads: Thread[] = []
  const threadParticipants: ThreadParticipant[] = []
  const threadContexts: ThreadContext[] = []
  const chatConfigs: ChatConfig[] = []
  const messages: Message[] = []
  const events: WorkEvent[] = []
  const pullRequests: PullRequest[] = []

  const eventBase = {
    workspaceId: MOCK_WORKSPACE_ID,
  }

  ws.tasks.forEach((task, index) => {
    const createdAt = task.activity.at(-1)?.at ?? new Date(Date.now() - 86_400_000).toISOString()
    const updatedAt = task.activity[0]?.at ?? createdAt
    tasks.push({
      id: task.id,
      workspaceId: MOCK_WORKSPACE_ID,
      seq: ws.tasks.length - index,
      title: task.title,
      description: task.description,
      status: task.status,
      progress: task.progress,
      branch: task.branch ?? null,
      createdBy: task.participantIds[0] ?? MOCK_DEFAULT_USER_ID,
      createdAt,
      updatedAt,
    })

    task.participantIds.forEach((actorId) => {
      taskAssignees.push({ taskId: task.id, actorId, actorKind: kindOf(actorId, agents) })
    })

    task.remaining.forEach((text, position) => {
      checklistItems.push({ id: `${task.id}-c${position}`, taskId: task.id, text, done: false, position })
    })

    task.files.forEach((filePath) => taskFiles.push({ taskId: task.id, filePath }))

    task.changes.forEach((change, i) => {
      taskChanges.push({
        id: `${task.id}-ch${i}`,
        taskId: task.id,
        filePath: change.file,
        summary: change.summary,
        additions: change.additions,
        deletions: change.deletions,
      })
    })

    task.tests.forEach((test, i) => {
      taskTests.push({ id: `${task.id}-t${i}`, taskId: task.id, name: test.name, status: test.status })
    })

    // Every task gets exactly one canonical thread, keyed by subject.
    const threadId = taskThreadId(task.id)
    threads.push({
      id: threadId,
      workspaceId: MOCK_WORKSPACE_ID,
      kind: 'task',
      subjectId: task.id,
      title: null,
      visibility: 'team',
      createdBy: task.participantIds[0] ?? MOCK_DEFAULT_USER_ID,
      createdAt,
    })
    task.participantIds.forEach((actorId, i) => {
      threadParticipants.push({
        threadId,
        actorId,
        actorKind: kindOf(actorId, agents),
        role: i === 0 ? 'owner' : 'watcher',
      })
    })
    task.conversation.forEach((msg) => {
      messages.push({
        id: msg.id,
        threadId,
        authorId: msg.authorId,
        authorKind: kindOf(msg.authorId, agents),
        body: msg.body,
        createdAt: msg.at,
      })
    })

    // The per-task activity arrays are just events that happened to be filed under a task.
    task.activity.forEach((ev) => {
      events.push({
        ...eventBase,
        id: ev.id,
        actorId: ev.actorId,
        actorKind: kindOf(ev.actorId, agents),
        verb: 'task.activity',
        text: ev.text,
        taskId: ev.taskId ?? task.id,
        filePath: ev.file ?? null,
        createdAt: ev.at,
      })
    })
  })

  ws.events.forEach((ev) => {
    events.push({
      ...eventBase,
      id: ev.id,
      actorId: ev.actorId,
      actorKind: kindOf(ev.actorId, agents),
      verb: 'workspace.activity',
      text: ev.text,
      taskId: ev.taskId ?? null,
      filePath: ev.file ?? null,
      createdAt: ev.at,
    })
  })

  const projectThread = projectThreadId()
  threads.push({
    id: projectThread,
    workspaceId: MOCK_WORKSPACE_ID,
    kind: 'project',
    subjectId: null,
    title: ws.name,
    visibility: 'team',
    createdBy: MOCK_DEFAULT_USER_ID,
    createdAt: ws.projectThread[0]?.at ?? new Date(Date.now() - 86_400_000).toISOString(),
  })
  ws.projectThread.forEach((msg) => {
    messages.push({
      id: msg.id,
      threadId: projectThread,
      authorId: msg.authorId,
      authorKind: kindOf(msg.authorId, agents),
      body: msg.body,
      createdAt: msg.at,
    })
  })

  seedChats().forEach((chat) => {
    threads.push({
      id: chat.id,
      workspaceId: MOCK_WORKSPACE_ID,
      kind: 'chat',
      subjectId: null,
      title: chat.title,
      // Chats are private by default: the owner and whoever they invite, nobody else.
      visibility: 'private',
      createdBy: chat.ownerId,
      createdAt: chat.messages[0]?.at ?? new Date(Date.now() - 3_600_000).toISOString(),
    })
    threadParticipants.push({
      threadId: chat.id,
      actorId: chat.ownerId,
      actorKind: 'user',
      role: 'owner',
    })
    threadParticipants.push({
      threadId: chat.id,
      actorId: chat.agentId,
      actorKind: 'agent',
      role: 'watcher',
    })
    chat.watcherIds.forEach((actorId) => {
      threadParticipants.push({
        threadId: chat.id,
        actorId,
        actorKind: kindOf(actorId, agents),
        role: 'watcher',
      })
    })
    chatConfigs.push({
      threadId: chat.id,
      agentId: chat.agentId,
      model: chat.model,
      branch: chat.branch,
    })
    chat.files.forEach((value) => threadContexts.push({ threadId: chat.id, kind: 'file', value }))
    chat.mcps.forEach((value) => threadContexts.push({ threadId: chat.id, kind: 'mcp', value }))
    chat.messages.forEach((msg) => {
      messages.push({
        id: msg.id,
        threadId: chat.id,
        authorId: msg.authorId,
        authorKind: kindOf(msg.authorId, agents),
        body: msg.body,
        createdAt: msg.at,
      })
    })
  })

  // The fixture's per-file `agentNote` was a message wearing a different hat: an agent
  // saying something about a file. It becomes a message in that file's thread.
  Object.values(ws.fileContents).forEach((file) => {
    if (!file.agentNote) return
    const threadId = fileThreadId(file.path)
    const createdAt = new Date(Date.now() - 15 * 60_000).toISOString()
    threads.push({
      id: threadId,
      workspaceId: MOCK_WORKSPACE_ID,
      kind: 'file',
      subjectId: file.path,
      title: null,
      visibility: 'team',
      createdBy: file.agentNote.agentId,
      createdAt,
    })
    threadParticipants.push({
      threadId,
      actorId: file.agentNote.agentId,
      actorKind: 'agent',
      role: 'owner',
    })
    messages.push({
      id: `fn-${file.path}`,
      threadId,
      authorId: file.agentNote.agentId,
      authorKind: 'agent',
      body: file.agentNote.text,
      createdAt,
    })
  })

  ws.pullRequests.forEach((pr) => {
    pullRequests.push({
      id: `pr-${pr.number}`,
      workspaceId: MOCK_WORKSPACE_ID,
      number: pr.number,
      title: pr.title,
      state: pr.state,
      authorId: pr.authorId,
      taskId: pr.taskId ?? null,
    })
  })

  const integrations: Integration[] = ws.integrations.map((i) => ({
    id: i.id,
    orgId: MOCK_ORG_ID,
    kind: i.id,
    name: i.name,
    detail: i.detail,
  }))

  return {
    seq: 0,
    org: {
      id: MOCK_ORG_ID,
      name: 'Fintech',
      slug: 'fintech',
      licenseKind: ws.license.kind,
    },
    workspace: {
      id: MOCK_WORKSPACE_ID,
      orgId: MOCK_ORG_ID,
      name: ws.name,
      repoUrl: ws.repo,
      defaultBranch: ws.branch,
    },
    users,
    agents,
    orgMemberships,
    workspaceMemberIds: users.map((u) => u.id),
    tasks,
    taskAssignees,
    checklistItems,
    taskFiles,
    taskChanges,
    taskTests,
    pullRequests,
    threads,
    threadParticipants,
    threadContexts,
    chatConfigs,
    messages,
    threadReads: [],
    events,
    reviewDecisions: [],
    integrations,
  }
}

/**
 * Initial presence for the fixture actors. Presence is ephemeral by definition, so this
 * is the mock server's starting state, not stored data.
 */
export function buildMockPresence(): Presence[] {
  const now = new Date().toISOString()
  return workspaceSeed.members.map((m) => ({
    workspaceId: MOCK_WORKSPACE_ID,
    actorId: m.id,
    actorKind: m.kind === 'agent' ? 'agent' : 'user',
    state: m.state,
    activity: m.activity,
    progress: m.progress ?? null,
    currentTaskId: m.currentTaskId ?? null,
    filePath: m.files?.[0] ?? null,
    updatedAt: now,
  }))
}

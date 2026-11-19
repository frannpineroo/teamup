/**
 * Normalized entity types. These mirror `shared/entities.md` field for field and are the
 * canonical client-side shape: everything the store holds, everything the wire carries.
 *
 * View models built on top of these (the flattened `Member`, `TaskView`, ...) live in
 * `src/types.ts` and are produced by `src/store/selectors.ts`.
 */

export type Id = string
export type Timestamp = string

export type ActorKind = 'user' | 'agent'
export type OrgRole = 'owner' | 'admin' | 'member' | 'guest'
export type LicenseKind = 'standard' | 'enterprise'
export type PresenceState = 'active' | 'away' | 'idle' | 'working' | 'paused' | 'review'
export type TaskStatus = 'backlog' | 'in_progress' | 'review' | 'completed'
export type TaskPriority = 'none' | 'low' | 'medium' | 'high' | 'urgent'
export type LabelColor = 'gray' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink'

/** The enum in order; a new label takes the next color by how many labels exist. */
export const LABEL_COLORS: LabelColor[] = ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink']
export type TestStatus = 'pass' | 'fail' | 'running' | 'queued'
export type ThreadKind = 'project' | 'task' | 'file' | 'member' | 'chat'
export type ThreadVisibility = 'private' | 'team' | 'org'
export type ThreadRole = 'owner' | 'watcher'
export type ContextKind = 'file' | 'mcp'
export type ReviewDecisionKind = 'accepted' | 'rejected'
export type PrState = 'open' | 'draft' | 'merged' | 'closed'

export type User = {
  id: Id
  email: string
  name: string
  initials: string
  title?: string | null
  avatarUrl?: string | null
}

export type Agent = {
  id: Id
  orgId: Id
  name: string
  initials: string
  provider: string
  model: string
  label?: string | null
  systemPrompt?: string | null
}

export type Org = {
  id: Id
  name: string
  slug: string
  licenseKind: LicenseKind
}

export type OrgMembership = {
  orgId: Id
  userId: Id
  role: OrgRole
}

export type WorkspaceMeta = {
  id: Id
  orgId: Id
  name: string
  repoUrl?: string | null
  defaultBranch: string
}

export type Integration = {
  id: Id
  orgId: Id
  kind: string
  name: string
  detail?: string | null
}

/**
 * Presence is ephemeral. It arrives over the WebSocket, expires on a TTL, and is never
 * persisted server-side. Anything durable about an actor belongs on `User` or `Agent`.
 */
/** One of a user's worktrees, as their presence tells it. `working`: an agent runs in it. */
export type PresenceWorktree = { name: string; branch: string; taskId?: Id; working: boolean; waiting?: boolean }

export type Presence = {
  workspaceId: Id
  actorId: Id
  actorKind: ActorKind
  state: PresenceState
  activity: string
  progress?: number | null
  currentTaskId?: Id | null
  filePath?: string | null
  worktrees?: PresenceWorktree[]
  updatedAt: Timestamp
  expiresAt?: Timestamp
}

export type Task = {
  id: Id
  workspaceId: Id
  seq: number
  title: string
  description: string
  status: TaskStatus
  progress: number
  branch?: string | null
  priority: TaskPriority
  /** YYYY-MM-DD */
  dueDate?: string | null
  createdBy: Id
  createdAt: Timestamp
  updatedAt: Timestamp
}

export type TaskAssignee = {
  taskId: Id
  actorId: Id
  actorKind: ActorKind
}

export type Label = {
  id: Id
  workspaceId: Id
  name: string
  color: LabelColor
  createdBy: Id
  createdAt: Timestamp
}

export type TaskLabel = {
  taskId: Id
  labelId: Id
}

export type ChecklistItem = {
  id: Id
  taskId: Id
  text: string
  done: boolean
  position: number
}

export type TaskFile = {
  taskId: Id
  filePath: string
}

export type TaskChange = {
  id: Id
  taskId: Id
  filePath: string
  summary: string
  additions: number
  deletions: number
}

export type TaskTest = {
  id: Id
  taskId: Id
  name: string
  status: TestStatus
}

export type PullRequest = {
  id: Id
  workspaceId: Id
  number: number
  title: string
  state: PrState
  authorId: Id
  taskId?: Id | null
  branch: string
  base: string
  headSha: string
  createdAt: Timestamp
  updatedAt: Timestamp
}

/** Pins a message to one line of a pull request's diff: "new" counts lines of the head,
 * "old" of the merge base. */
export type MessageAnchor = { filePath: string; line: number; side: 'old' | 'new'; commitSha: string }

export type Thread = {
  id: Id
  workspaceId: Id
  kind: ThreadKind
  subjectId?: string | null
  title?: string | null
  visibility: ThreadVisibility
  createdBy: Id
  createdAt: Timestamp
}

export type ThreadParticipant = {
  threadId: Id
  actorId: Id
  actorKind: ActorKind
  role: ThreadRole
}

export type ThreadContext = {
  threadId: Id
  kind: ContextKind
  value: string
}

export type ChatConfig = {
  threadId: Id
  agentId: Id
  model: string
  branch: string
}

export type ThreadRead = {
  threadId: Id
  userId: Id
  lastReadAt: Timestamp
}

export type Message = {
  id: Id
  threadId: Id
  authorId: Id
  authorKind: ActorKind
  body: string
  createdAt: Timestamp
  editedAt?: Timestamp | null
  anchor?: MessageAnchor | null
}

export type WorkEvent = {
  id: Id
  workspaceId: Id
  actorId: Id
  actorKind: ActorKind
  verb: string
  text: string
  taskId?: Id | null
  filePath?: string | null
  createdAt: Timestamp
}

export type ReviewDecision = {
  id: Id
  workspaceId: Id
  prId?: Id | null
  filePath?: string | null
  commitSha: string
  decision: ReviewDecisionKind
  actorId: Id
  note?: string | null
  createdAt: Timestamp
}

/** The normalized store. Collections are keyed by id; joins are keyed by parent id. */
export type Entities = {
  org: Org
  workspace: WorkspaceMeta
  users: Record<Id, User>
  agents: Record<Id, Agent>
  orgMemberships: OrgMembership[]
  workspaceMemberIds: Id[]
  presence: Record<Id, Presence>
  tasks: Record<Id, Task>
  taskOrder: Id[]
  assigneesByTask: Record<Id, TaskAssignee[]>
  labels: Record<Id, Label>
  labelOrder: Id[]
  labelsByTask: Record<Id, Id[]>
  checklistItems: Record<Id, ChecklistItem>
  checklistByTask: Record<Id, Id[]>
  filesByTask: Record<Id, string[]>
  changesByTask: Record<Id, TaskChange[]>
  testsByTask: Record<Id, TaskTest[]>
  pullRequests: Record<Id, PullRequest>
  threads: Record<Id, Thread>
  participantsByThread: Record<Id, ThreadParticipant[]>
  contextsByThread: Record<Id, ThreadContext[]>
  chatConfigs: Record<Id, ChatConfig>
  messages: Record<Id, Message>
  messageIdsByThread: Record<Id, Id[]>
  readsByThread: Record<Id, ThreadRead[]>
  events: WorkEvent[]
  reviewDecisions: ReviewDecision[]
  integrations: Integration[]
}

export function emptyEntities(): Entities {
  return {
    org: { id: '', name: '', slug: '', licenseKind: 'standard' },
    workspace: { id: '', orgId: '', name: '', repoUrl: null, defaultBranch: 'main' },
    users: {},
    agents: {},
    orgMemberships: [],
    workspaceMemberIds: [],
    presence: {},
    tasks: {},
    taskOrder: [],
    assigneesByTask: {},
    labels: {},
    labelOrder: [],
    labelsByTask: {},
    checklistItems: {},
    checklistByTask: {},
    filesByTask: {},
    changesByTask: {},
    testsByTask: {},
    pullRequests: {},
    threads: {},
    participantsByThread: {},
    contextsByThread: {},
    chatConfigs: {},
    messages: {},
    messageIdsByThread: {},
    readsByThread: {},
    events: [],
    reviewDecisions: [],
    integrations: [],
  }
}

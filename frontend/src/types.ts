import type { LabelColor, MessageAnchor, PresenceWorktree, PrState, TaskPriority } from './domain/types'

export type { LabelColor, MessageAnchor, PrState, TaskPriority }

export type View = 'terminal' | 'overview' | 'tasks' | 'reviews' | 'team' | 'database' | 'settings'

/** The sections of Settings: the app's first, then the open project's. */
export type SettingsSection = 'editor' | 'appearance' | 'account' | 'general' | 'labels' | 'members' | 'invitations' | 'danger'

export type MemberKind = 'human' | 'agent'

export type MemberState =
  | 'offline'
  | 'active'
  | 'away'
  | 'idle'
  | 'working'
  | 'paused'
  | 'review'

export type TaskStatus = 'backlog' | 'in_progress' | 'review' | 'completed'

export type TestStatus = 'pass' | 'fail' | 'running' | 'queued'

export type PromptKind = 'create-task' | 'assign-person' | 'assign-agent' | 'send-message' | 'new-group'

export type Focus =
  | { type: 'project' }
  | { type: 'task'; id: string }
  | { type: 'file'; path: string }
  | { type: 'member'; id: string }
  | { type: 'channel'; id: string }
  | { type: 'pr'; number: number }

/** Unread messages in one conversation (or summed over several). */
export type Unread = { count: number; mentioned: boolean }

export type UnreadIndex = {
  byThread: Record<string, Unread>
  /** One-to-one chats summed per teammate. */
  byMember: Record<string, Unread>
  total: Unread
}

/** General or a group: a conversation shown in Team's Channels section. */
export type Channel = {
  id: string
  kind: 'general' | 'group'
  title: string
  participantIds: string[]
  /** People with role owner (who may remove others). Empty for General. */
  ownerIds: string[]
  messages: Message[]
}

export type Member = {
  id: string
  kind: MemberKind
  name: string
  initials: string
  title?: string
  provider?: string
  model?: string
  label?: string
  state: MemberState
  activity: string
  progress?: number
  currentTaskId?: string
  worktrees?: PresenceWorktree[]
  files?: string[]
  notes?: string[]
}

export type Message = {
  id: string
  authorId: string
  body: string
  at: string
  anchor?: MessageAnchor
}

export type ActivityEvent = {
  id: string
  at: string
  actorId: string
  text: string
  taskId?: string
  file?: string
}

export type Change = {
  file: string
  summary: string
  additions: number
  deletions: number
}

export type TestResult = {
  name: string
  status: TestStatus
}

/** A reviewer's latest decision; stale when it was made on another head. */
export type ReviewVerdict = { actorId: string; decision: 'accepted' | 'rejected'; note?: string; commitSha: string; at: string; stale: boolean }

export type PullRequest = {
  id: string
  number: number
  title: string
  state: PrState
  authorId: string
  taskId?: string
  branch: string
  base: string
  headSha: string
  updatedAt: string
  verdicts: ReviewVerdict[]
  comments: number
}

/** What a task knows of its pull request; the full one is index.prsById. */
export type PrRef = { id: string; number: number; state: PrState }

export type Task = {
  id: string
  seq: number
  title: string
  description: string
  status: TaskStatus
  progress: number
  participantIds: string[]
  branch?: string
  priority: TaskPriority
  /** YYYY-MM-DD */
  dueDate?: string
  labelIds: string[]
  updatedAt: string
  files: string[]
  pr?: PrRef
  checklist: { id: string; text: string; done: boolean }[]
  conversation: Message[]
  activity: ActivityEvent[]
  changes: Change[]
  tests: TestResult[]
}

export type Label = { id: string; name: string; color: LabelColor }

export type FileKind = 'dir' | 'file'

export type FileNode = {
  name: string
  path: string
  kind: FileKind
  children?: FileNode[]
}

export type DiffLine = {
  type: 'ctx' | 'add' | 'del'
  text: string
}

export type ProjectFile = {
  path: string
  content: string
  usedByTaskIds: string[]
  modifierId?: string
  pr?: number
  activity: string[]
  diff?: DiffLine[]
  /** Deleted since HEAD: only the diff exists. */
  deleted?: boolean
  agentNote?: { agentId: string; text: string }
}

export type Integration = {
  id: string
  name: string
  detail: string
}

export type TeamLicense = {
  kind: 'standard' | 'enterprise'
}

export type Toast = {
  id: string
  text: string
}

export type ChatSession = {
  id: string
  title: string
  messages: Message[]
  participantIds: string[]
  /** A titled chat is a group; an untitled one is a one-to-one conversation. */
  isGroup: boolean
}

export type Workspace = {
  id: string
  name: string
  repo: string
  branch: string
  members: Member[]
  tasks: Task[]
  labels: Label[]
  files: FileNode
  fileContents: Record<string, ProjectFile>
  events: ActivityEvent[]
  projectThread: Message[]
  pullRequests: PullRequest[]
  integrations: Integration[]
  license: TeamLicense
}

/** shared/api.md GET /v1/workspaces/{id}/summaries. */
export type SummarySource = { type: string; id: string }
export type SummaryBullet = { text: string; source: SummarySource }
export type Summary = {
  scope: string
  subjectId: string
  headline: string
  bullets: SummaryBullet[]
  status: string
  generatedAt: string | null
  model: string | null
  /** Present on agent summaries; sourced from the persisted AgentRun. */
  agentStatus?: 'queued' | 'running' | 'paused' | 'succeeded' | 'failed' | 'cancelled' | null
  /** Present on agent summaries; null when the run has no associated task. */
  taskId?: string | null
}
export type AttentionItem = {
  kind: string
  reason: string
  severity: string
  source: SummarySource
  createdAt: string
}
export type SummariesResponse = {
  enabled: boolean
  team: Summary | null
  attention: AttentionItem[]
  branches: Summary[]
  agents: Summary[]
}
/** Bridge event teamup:summary, from the stream's summary frame. */
export type SummaryEvent = {
  workspaceId: string
  scope: string
  subjectId: string
  status: string
  generatedAt: string | null
}
/** Local desktop link and current AgentRunStatus for one run ID. */
export type AgentRunTarget = { terminalId: string; taskId: string; status: string }

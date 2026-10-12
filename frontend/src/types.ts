import type { LabelColor, TaskPriority } from './domain/types'

export type { LabelColor, TaskPriority }

export type View = 'terminal' | 'overview' | 'tasks' | 'team' | 'settings'

/** The sections of Settings: the app's first, then the open project's. */
export type SettingsSection = 'personalization' | 'account' | 'general' | 'labels' | 'members' | 'invitations' | 'danger'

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
  files?: string[]
  notes?: string[]
}

export type Message = {
  id: string
  authorId: string
  body: string
  at: string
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

export type PullRequest = {
  number: number
  title: string
  state: 'open' | 'draft' | 'merged'
  authorId: string
  taskId?: string
}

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
  pr?: PullRequest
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

export type View = 'overview' | 'chat' | 'tasks' | 'project' | 'team' | 'activity'

export type MemberKind = 'human' | 'agent'

export type MemberState =
  | 'active'
  | 'away'
  | 'idle'
  | 'working'
  | 'paused'
  | 'review'

export type TaskStatus = 'backlog' | 'in_progress' | 'review' | 'completed'

export type TestStatus = 'pass' | 'fail' | 'running' | 'queued'

export type PromptKind =
  | 'create-task'
  | 'assign-person'
  | 'assign-agent'
  | 'start-agent'
  | 'ask-agent'
  | 'message'
  | 'switch-project'

export type Focus =
  | { type: 'project' }
  | { type: 'task'; id: string }
  | { type: 'file'; path: string }
  | { type: 'member'; id: string }
  | { type: 'pr'; number: number }
  | { type: 'chat' }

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
  title: string
  description: string
  status: TaskStatus
  progress: number
  participantIds: string[]
  branch?: string
  files: string[]
  pr?: PullRequest
  checklist: { id: string; text: string; done: boolean }[]
  conversation: Message[]
  activity: ActivityEvent[]
  changes: Change[]
  tests: TestResult[]
}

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
  agentId: string
  model: string
  branch: string
  draft: string
  messages: Message[]
  files: string[]
  mcps: string[]
  ownerId: string
  watcherIds: string[]
}

export type Workspace = {
  id: string
  name: string
  repo: string
  branch: string
  members: Member[]
  tasks: Task[]
  files: FileNode
  fileContents: Record<string, ProjectFile>
  events: ActivityEvent[]
  projectThread: Message[]
  pullRequests: PullRequest[]
  integrations: Integration[]
  license: TeamLicense
}

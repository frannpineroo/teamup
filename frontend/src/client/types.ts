/**
 * The `WorkspaceClient` port from `shared/api.md`.
 *
 * The UI never speaks HTTP or WebSocket directly. It depends on this interface, which has
 * two implementations: an HTTP/WS client for the browser and a bridge to the Go services
 * inside the Wails desktop app. Swapping them requires no
 * change in any view.
 */

import type { AnyOp } from '../domain/ops'
import type {
  Agent,
  ChatConfig,
  ChecklistItem,
  Integration,
  Label,
  Message,
  Org,
  OrgRole,
  Presence,
  PullRequest,
  ReviewDecision,
  Task,
  TaskAssignee,
  TaskChange,
  TaskFile,
  TaskLabel,
  TaskTest,
  Thread,
  ThreadContext,
  ThreadParticipant,
  ThreadRead,
  User,
  WorkEvent,
  WorkspaceMeta,
} from '../domain/types'
import type { AgentRunTarget, SummariesResponse, SummaryEvent } from '../types'

export type AuthProvider = 'github' | 'google'
export type AuthMethod = 'email' | AuthProvider
/** Why there is no session: expired carries the last signed-in email. */
export type SignedOutReason = { reason: 'expired' | 'none'; email: string | null }

export type SessionOrg = Org & { role: OrgRole }
export type SessionWorkspace = WorkspaceMeta & { role: OrgRole }

export type Session = {
  user: User
  orgs: SessionOrg[]
  workspaces: SessionWorkspace[]
}

/** Wire shape of `GET /v1/workspaces/{id}/snapshot`: flat arrays, normalized on arrival. */
export type SnapshotDTO = {
  seq: number
  workspace: WorkspaceMeta
  org: Org
  users: User[]
  agents: Agent[]
  tasks: Task[]
  taskAssignees: TaskAssignee[]
  labels: Label[]
  taskLabels: TaskLabel[]
  checklistItems: ChecklistItem[]
  taskFiles: TaskFile[]
  taskChanges: TaskChange[]
  taskTests: TaskTest[]
  pullRequests: PullRequest[]
  threads: Thread[]
  threadParticipants: ThreadParticipant[]
  threadContexts: ThreadContext[]
  chatConfigs: ChatConfig[]
  messages: Message[]
  threadReads: ThreadRead[]
  events: WorkEvent[]
  reviewDecisions: ReviewDecision[]
  integrations: Integration[]
}

export type ConnectionStatus = 'offline' | 'connecting' | 'live' | 'syncing' | 'error'

export type PresenceInput = {
  state: Presence['state']
  activity: string
  currentTaskId?: string | null
  filePath?: string | null
  progress?: number | null
  worktrees?: Presence['worktrees']
}

export type SubscriptionHandlers = {
  /** Read at connect and at every reconnect so `hello` never replays what we already have. */
  lastSeq: () => number
  onOps: (ops: AnyOp[]) => void
  onPresence: (entries: Presence[]) => void
  onTyping: (threadId: string, actorId: string) => void
  onStatus: (status: ConnectionStatus, detail?: string) => void
  /** The gap exceeded the oplog retention window; the store must refetch the snapshot. */
  onResync: () => void
  /** Access to this project ended (removed, or the project was deleted); the stream does
   * not reconnect. */
  onRevoked?: () => void
}

export type GitFileKind = 'dir' | 'file'

export type GitFileNode = {
  name: string
  path: string
  kind: GitFileKind
  children?: GitFileNode[]
}

export type GitFile = {
  path: string
  content: string
  binary: boolean
  size: number
  sha: string
  truncated?: boolean
}

export type GitDiffLine = {
  type: 'ctx' | 'add' | 'del'
  text: string
  oldLine?: number | null
  newLine?: number | null
}

export type GitChange = { path: string; kind: 'modified' | 'added' | 'deleted' }

export type PrFile = { path: string; kind: 'modified' | 'added' | 'deleted'; additions: number | null; deletions: number | null }

export type PrCompare = { mergeBase: string; headSha: string; files: PrFile[] }

export type GitStatus = {
  staged: string[]
  unstaged: string[]
  untracked: string[]
  /** One entry per path that differs from HEAD, staged or not. */
  changes: GitChange[]
}

/** This device's link between the active workspace and a local clone. */
export type WorkspaceFolder = { path: string; state: 'none' | 'linked' | 'missing'; branch: string }

/** Where the checked-out branch stands against its upstream on origin. */
export type GitSync = { upstream: string; ahead: number; behind: number; detached: boolean; hasRemote: boolean }
export type GitBranchRef = { name: string; remote: boolean; current: boolean }
/** A branch with its last commit; committedAt is ISO 8601. */
export type GitRecentBranch = { name: string; remote: boolean; current: boolean; author: string; committedAt: string }

export type DbColumn = { name: string; type: string; nullable: boolean; primaryKey: boolean }
export type DbForeignKey = { columns: string[]; refTable: string; refColumns: string[] }
export type DbTable = { name: string; source: string; columns: DbColumn[]; foreignKeys: DbForeignKey[] }
export type DbWarning = { path: string; line: number; message: string }
export type DbSchema = { tables: DbTable[]; warnings: DbWarning[] }
/** The project's database schema from its repository files; `head` is missing without
 * commits, and `unchanged` answers a matching stamp with nothing else. */
export type DbSchemaRead = { stamp: string; unchanged: boolean; current?: DbSchema; head?: DbSchema; files?: string[] }

/**
 * The real repository. Desktop only: the bridge reads this device's clone through go-git
 * and writes with the system git; the browser client rejects every call.
 */
export type GitPort = {
  listFiles(): Promise<{ files: string[]; truncated: boolean }>
  tree(ref?: string): Promise<GitFileNode>
  file(path: string, ref?: string): Promise<GitFile>
  /** Omitting both refs diffs the working tree against HEAD, which is what review shows. */
  diff(path: string, from?: string, to?: string): Promise<GitDiffLine[]>
  status(): Promise<GitStatus>
  branches(): Promise<string[]>
  head(): Promise<string>
  folder(): Promise<WorkspaceFolder>
  /** System folder dialog; '' when cancelled. */
  pickFolder(): Promise<string>
  /** Any folder inside a clone links the clone's root. */
  link(path: string): Promise<WorkspaceFolder>
  /** Clones with the system git into parentDir/<repo name>, then links it. */
  clone(url: string, parentDir: string): Promise<WorkspaceFolder>
  /** Upstream and ahead/behind counts of the checked-out branch. */
  sync(): Promise<GitSync>
  fetch(): Promise<void>
  /** Local branches, then origin's branches that have no local branch of the same name. */
  allBranches(): Promise<GitBranchRef[]>
  /** Up to limit branches, newest commit first; same set as allBranches. */
  recentBranches(limit: number): Promise<GitRecentBranch[]>
  /** Schema from the clone's SQL migrations and schema.prisma. */
  schema(stamp: string): Promise<DbSchemaRead>
  /** A pull request's files: origin/<branch> against its merge base with origin/<base>. No fetch. */
  compare(base: string, branch: string): Promise<PrCompare>
  /** origin's default branch; '' when it cannot tell. */
  defaultBase(): Promise<string>
  /** Whether headSha is already in origin/<base>. */
  isMerged(headSha: string, base: string): Promise<boolean>
  /** A local branch, or origin/<x>, which creates the local x that tracks it. */
  checkout(name: string): Promise<WorkspaceFolder>
  createBranch(name: string): Promise<WorkspaceFolder>
  /** Fast-forward only; a diverged branch fails with `diverged`. */
  pull(): Promise<void>
  /** Commits exactly these paths, running the repository's hooks. */
  commit(paths: string[], message: string): Promise<void>
  /** Publishes the branch on origin when it has no upstream yet. */
  push(): Promise<void>
}

/** An agent CLI from the desktop's catalog, and whether this machine has it. */
export type AgentCli = { id: string; name: string; installed: boolean; installCommand: string }
export type AgentClis = { clis: AgentCli[]; failed: boolean }
export type TerminalInfo = { id: string; cli: string; title: string; active: boolean; taskId?: string; worktree?: string }
/** The task a terminal tab is opened for: its owner shows as working on it while it lives. */
export type TerminalTask = { id: string; seq: number; prompt?: string }

/**
 * The embedded terminal. Desktop only; sessions never leave the device. `cli` is a catalog
 * id or '' for a plain shell. Output arrives as bytes so split UTF-8 sequences survive.
 */
export type TerminalPort = {
  supported(): Promise<boolean>
  clis(refresh?: boolean): Promise<AgentClis>
  /** `worktree` is the folder of one of the clone's worktrees; omitted, the clone itself. */
  open(workspaceId: string, cli: string, cols: number, rows: number, task?: TerminalTask, worktree?: string): Promise<TerminalInfo>
  resume(workspaceId: string, agent: string, sessionId: string, dir: string, cols: number, rows: number): Promise<TerminalInfo>
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  close(id: string): Promise<void>
  list(): Promise<TerminalInfo[]>
  onData(id: string, cb: (data: Uint8Array) => void): () => void
  onExit(id: string, cb: (code: number) => void): () => void
  /** An agent in some tab finished its turn. `cli` is its display name. */
  onState(cb: (e: { id: string; state: 'working' | 'waiting' | '' }) => void): () => void
  onWaiting(cb: (waiting: { id: string; cli: string }) => void): () => void
}

/** Where clicking a notification takes the user. */
export type NotificationTarget = {
  kind: 'terminal' | 'task'
  workspaceId?: string
  terminalId?: string
  taskId?: string
}

/** macOS notifications. Only the installed app shows them; under go run notify does nothing. */
export type NotificationPort = {
  notify(title: string, body: string, target: NotificationTarget): Promise<void>
  onOpen(cb: (target: NotificationTarget) => void): () => void
}

/** A task someone else assigned to the user, in any of their projects, not opened yet. */
export type Assignment = {
  workspaceId: string
  workspaceName: string
  taskId: string
  taskTitle: string
  actorId: string
  actorName: string
  opSeq: number
  at: string
}

export type AssignmentPort = {
  unseen(): Promise<Assignment[]>
  see(workspaceId: string, taskId: string): Promise<void>
  /** Reads every project now instead of at the next minute. */
  check(): void
  onNew(cb: (assignment: Assignment) => void): () => void
}

/** A worktree of the open project's clone on this device. `branch` is empty on a detached HEAD. */
export type Worktree = { path: string; name: string; branch: string; head: string; taskId?: string; main: boolean }
export type WorktreeInput = { name: string; branch: string; base?: string; taskId?: string }
export type WorktreeChanges = { uncommitted: number; unpushed: number; ignored: number }

export type WorktreePort = {
  /** The clone's worktrees, the main one first; none without a clone. */
  list(): Promise<Worktree[]>
  create(input: WorktreeInput): Promise<Worktree>
  rename(path: string, name: string): Promise<void>
  link(path: string, taskId: string): Promise<void>
  changes(path: string): Promise<WorktreeChanges>
  /** Ends its terminals first. With `force`, `seen` is how many uncommitted changes the user was
   * shown; more than that fails with `worktree_changed` and deletes nothing. */
  remove(path: string, force: boolean, seen: number): Promise<void>
  /** Makes it the git context; '' is the clone itself. */
  select(workspaceId: string, path: string): Promise<void>
}

export type OrgMember = { user: User; role: OrgRole }

/** Body of POST /v1/orgs/{orgId}/agents. The server derives `initials` when omitted. */
export type AgentInput = {
  name: string
  provider: string
  model: string
  initials?: string
  label?: string | null
  systemPrompt?: string | null
}

export type Invitation = {
  id: string
  orgId: string
  workspaceId: string
  email: string
  role: OrgRole
  invitedBy: string
  expiresAt: string
  acceptedAt: string | null
  acceptedBy: string | null
  revokedAt: string | null
  declinedAt: string | null
  createdAt: string
}

/** Body of POST /v1/workspaces; PATCH takes any subset. */
export type WorkspaceInput = { name: string; repoUrl?: string | null; defaultBranch?: string }
export type WorkspacePatch = Partial<WorkspaceInput>

/** A row of GET /v1/workspaces/{id}/invitations. */
export type PendingInvitation = {
  id: string
  email: string
  role: OrgRole
  invitedBy: string
  createdAt: string
  expiresAt: string
  expired: boolean
  declined: boolean
  declinedAt: string | null
}

/** A row of GET /v1/invitations/mine: an invitation to the signed-in user's email. */
export type MyInvitation = {
  id: string
  workspace: { id: string; name: string }
  role: OrgRole
  invitedBy: { id: string; name: string }
  createdAt: string
  expiresAt: string
}

/** A project linked on this device, for Home. */
export type RecentWorkspace = {
  workspaceId: string
  localPath: string
  displayPath: string
  lastOpenedAt: string | null
  missing: boolean
}

/** A clone picked or cloned on Home: its root, origin, and the session's projects on that repository. */
export type FolderInfo = { root: string; remoteUrl: string; matches: string[] }

/** Desktop only: this device's clones, for Home. Nothing here reaches the server. */
export type ProjectPort = {
  recent(): Promise<RecentWorkspace[]>
  inspectFolder(path: string): Promise<FolderInfo>
  cloneTo(url: string, parentDir: string): Promise<FolderInfo>
  link(workspaceId: string, path: string): Promise<WorkspaceFolder>
  forDir(dir: string): Promise<string>
  close(workspaceId: string): Promise<void>
}

export type Editor = { id: 'vscode' | 'cursor'; name: string; installed: boolean }

export type EditorPort = {
  list(): Promise<Editor[]>
  open(editor: string, path: string): Promise<void>
}

export type WorkspaceClient = {
  readonly kind: 'http' | 'bridge'
  session(): Promise<Session | null>
  authMethods(): Promise<AuthMethod[]>
  signIn(provider: AuthProvider): Promise<Session>
  emailSend(email: string): Promise<void>
  emailVerify(email: string, code: string, name?: string): Promise<Session>
  /** Cancels the signIn in flight, which then fails with code cancelled. */
  cancelSignIn(): Promise<void>
  signedOutReason(): Promise<SignedOutReason>
  /** Bridge event auth:expired: the session was rejected while in use. */
  onAuthExpired(cb: () => void): () => void
  signOut(): Promise<void>
  snapshot(workspaceId: string): Promise<SnapshotDTO>
  /** Resolves once the ops are durably queued, not once they are acknowledged. */
  mutate(workspaceId: string, ops: AnyOp[]): Promise<void>
  subscribe(workspaceId: string, handlers: SubscriptionHandlers): () => void
  publishPresence(workspaceId: string, presence: PresenceInput): void
  typing(workspaceId: string, threadId: string): void
  git: GitPort
  agentSessions: AgentSessionPort
  terminal: TerminalPort
  notifications: NotificationPort
  assignments: AssignmentPort
  worktrees: WorktreePort
  // Org administration (REST, not ops). After createAgent the client refetches the snapshot.
  listMembers(orgId: string): Promise<OrgMember[]>
  listAgents(orgId: string): Promise<Agent[]>
  /** The AI summaries of a project; the Go side serves its last stored answer when offline. */
  summaries(workspaceId: string): Promise<SummariesResponse>
  /** Looks up this device's terminal/task and the actual status for a local agent run. */
  agentRunTarget(runId: string): Promise<AgentRunTarget | null>
  /** Bridge event teamup:summary: a summary changed or started generating. */
  onSummary(cb: (event: SummaryEvent) => void): () => void
  createAgent(orgId: string, input: AgentInput): Promise<Agent>
  // Projects (REST, not ops). createWorkspace, updateWorkspace and acceptInvitation(ById) refresh
  // the cached session on the Go side.
  createWorkspace(input: WorkspaceInput): Promise<SessionWorkspace>
  updateWorkspace(workspaceId: string, patch: WorkspacePatch): Promise<SessionWorkspace>
  listWorkspaceMembers(workspaceId: string): Promise<OrgMember[]>
  createInvitation(
    workspaceId: string,
    email: string,
    role: OrgRole,
  ): Promise<{ invitation: Invitation; token: string; emailSent: boolean }>
  listInvitations(workspaceId: string): Promise<PendingInvitation[]>
  revokeInvitation(workspaceId: string, invitationId: string): Promise<void>
  acceptInvitation(token: string): Promise<{ workspace: SessionWorkspace }>
  listMyInvitations(): Promise<MyInvitation[]>
  acceptInvitationById(id: string): Promise<{ workspace: SessionWorkspace }>
  declineInvitation(id: string): Promise<void>
  deleteWorkspace(workspaceId: string): Promise<void>
  updateMember(workspaceId: string, userId: string, role: OrgRole): Promise<OrgMember>
  /** The caller's own id is leaving the project. */
  removeMember(workspaceId: string, userId: string): Promise<void>
  projects: ProjectPort
  editors: EditorPort
}

export class ApiError extends Error {
  readonly code: string
  readonly status?: number

  constructor(code: string, message: string, status?: number) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

/** The api.md / bridge error code of a failure, whichever module instance of ApiError
 * (or plain object) carries it. */
export function errorCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : undefined
}

export type AgentSession = {
  id: string; agent: string; dir: string; dirExists: boolean; firstPrompt: string; lastReply: string
  messages: number; subagents: number; model: string; startedAt: string; updatedAt: string; modifiedAt: string
}
export type AgentSessionPort = { list(): Promise<AgentSession[]>; modified(agent: string, sessionId: string): Promise<string> }

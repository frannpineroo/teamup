import type { AgentSession } from '../client/types'
/** In-memory WorkspaceClient for tests only. Starts empty; tests fill it. */
import { vi } from 'vitest'
import { createTerminalRouter } from '../client/terminalEvents'
import type {
  AgentClis,
  Editor,
  Assignment,
  DbSchemaRead,
  PrCompare,
  GitBranchRef,
  GitRecentBranch,
  GitDiffLine,
  GitFile,
  GitFileNode,
  GitStatus,
  GitSync,
  AgentInput,
  AuthMethod,
  FolderInfo,
  Invitation,
  MyInvitation,
  SignedOutReason,
  PendingInvitation,
  RecentWorkspace,
  SessionWorkspace,
  WorkspaceInput,
  WorkspacePatch,
  OrgMember,
  PresenceInput,
  Session,
  SnapshotDTO,
  SubscriptionHandlers,
  NotificationTarget,
  Worktree,
  WorktreeChanges,
  WorktreeInput,
  TerminalInfo,
  TerminalTask,
  WorkspaceClient,
  WorkspaceFolder,
} from '../client/types'
import type { AnyOp } from '../domain/ops'
import type { Agent, OrgRole } from '../domain/types'
import type { AgentRunTarget, SummariesResponse, SummaryEvent } from '../types'
import { session, snapshotDTO, user } from './builders'

export class FakeClient implements WorkspaceClient {
  readonly kind = 'bridge' as const
  sessionValue: Session | null = session()
  snapshotValue: SnapshotDTO = snapshotDTO()
  mutated: AnyOp[][] = []
  presence: PresenceInput[] = []
  handlers: SubscriptionHandlers | null = null
  private seq = 0

  methodsValue: AuthMethod[] = ['email', 'github']
  reasonValue: SignedOutReason = { reason: 'none', email: null }
  private authExpired = new Set<() => void>()

  async session() {
    return this.sessionValue
  }
  async authMethods(): Promise<AuthMethod[]> {
    return this.methodsValue
  }
  signIn = vi.fn(async (_provider: string): Promise<Session> => this.sessionValue ?? session())
  emailSend = vi.fn(async (_email: string) => {})
  emailVerify = vi.fn(async (_email: string, _code: string, _name?: string): Promise<Session> => this.sessionValue ?? session())
  cancelSignIn = vi.fn(async () => {})
  async signedOutReason(): Promise<SignedOutReason> {
    return this.reasonValue
  }
  onAuthExpired(cb: () => void): () => void {
    this.authExpired.add(cb)
    return () => {
      this.authExpired.delete(cb)
    }
  }
  /** Fires auth:expired as the bridge does when a sync loop's refresh is rejected. */
  emitAuthExpired() {
    for (const cb of Array.from(this.authExpired)) cb()
  }
  signOut = vi.fn(async () => {})
  async snapshot(_workspaceId: string) {
    return this.snapshotValue
  }
  async mutate(_workspaceId: string, ops: AnyOp[]) {
    this.mutated.push(ops)
  }
  subscribe(_workspaceId: string, handlers: SubscriptionHandlers) {
    this.handlers = handlers
    handlers.onStatus('live')
    return () => {
      this.handlers = null
    }
  }
  publishPresence(_workspaceId: string, presence: PresenceInput) {
    this.presence.push(presence)
  }
  typingCalls: string[] = []
  typing(_workspaceId: string, threadId: string) {
    this.typingCalls.push(threadId)
  }
  async listMembers(_orgId: string): Promise<OrgMember[]> {
    return []
  }
  async listAgents(_orgId: string): Promise<Agent[]> {
    return []
  }
  summariesResponse: SummariesResponse = { enabled: false, team: null, attention: [], branches: [], agents: [] }
  async summaries(_workspaceId: string): Promise<SummariesResponse> {
    return this.summariesResponse
  }
  agentRunTargets: Record<string, AgentRunTarget | null> = {}
  async agentRunTarget(runId: string): Promise<AgentRunTarget | null> {
    return this.agentRunTargets[runId] ?? null
  }
  private summaryListeners = new Set<(event: SummaryEvent) => void>()
  onSummary(cb: (event: SummaryEvent) => void) {
    this.summaryListeners.add(cb)
    return () => void this.summaryListeners.delete(cb)
  }
  emitSummary(event: SummaryEvent) {
    this.summaryListeners.forEach((cb) => cb(event))
  }
  async createAgent(orgId: string, input: AgentInput): Promise<Agent> {
    return { id: 'agent-new', orgId, initials: '', ...input }
  }
  members: OrgMember[] = []
  invitations: PendingInvitation[] = []
  acceptResult: SessionWorkspace | null = null
  private created = 0
  async createWorkspace(input: WorkspaceInput): Promise<SessionWorkspace> {
    this.created += 1
    const ws: SessionWorkspace = {
      id: `ws-new-${this.created}`,
      orgId: 'org-1',
      name: input.name,
      repoUrl: input.repoUrl ?? null,
      defaultBranch: input.defaultBranch ?? 'main',
      role: 'owner',
    }
    if (this.sessionValue) this.sessionValue = { ...this.sessionValue, workspaces: [...this.sessionValue.workspaces, ws] }
    return ws
  }
  updateWorkspace = vi.fn(async (workspaceId: string, patch: WorkspacePatch): Promise<SessionWorkspace> => {
    const cur = this.sessionValue?.workspaces.find((w) => w.id === workspaceId)
    if (!cur) throw new Error('not found')
    const next = { ...cur, ...patch, repoUrl: patch.repoUrl === undefined ? cur.repoUrl : (patch.repoUrl ?? null) }
    if (this.sessionValue) {
      this.sessionValue = { ...this.sessionValue, workspaces: this.sessionValue.workspaces.map((w) => (w.id === workspaceId ? next : w)) }
    }
    return next
  })
  async listWorkspaceMembers(_workspaceId: string): Promise<OrgMember[]> {
    return this.members
  }
  createInvitation = vi.fn(async (workspaceId: string, email: string, role: OrgRole) => {
    const invitation: Invitation = {
      id: `inv-${email}`,
      orgId: 'org-1',
      workspaceId,
      email,
      role,
      invitedBy: 'user-1',
      expiresAt: '2030-01-01T00:00:00Z',
      acceptedAt: null,
      acceptedBy: null,
      revokedAt: null,
      declinedAt: null,
      createdAt: '2026-10-01T00:00:00Z',
    }
    this.invitations = [
      {
        id: invitation.id,
        email,
        role,
        invitedBy: 'user-1',
        createdAt: invitation.createdAt,
        expiresAt: invitation.expiresAt,
        expired: false,
        declined: false,
        declinedAt: null,
      },
      ...this.invitations,
    ]
    return { invitation, token: `token-${email}`, emailSent: this.emailSentValue }
  })
  emailSentValue = true
  async listInvitations(_workspaceId: string): Promise<PendingInvitation[]> {
    return this.invitations
  }
  revokeInvitation = vi.fn(async (_workspaceId: string, invitationId: string) => {
    this.invitations = this.invitations.filter((i) => i.id !== invitationId)
  })
  updateMember = vi.fn(async (_workspaceId: string, userId: string, role: OrgRole): Promise<OrgMember> => {
    const found = this.members.find((m) => m.user.id === userId)
    const next = { user: found?.user ?? user(userId), role }
    this.members = this.members.map((m) => (m.user.id === userId ? next : m))
    return next
  })
  removeMember = vi.fn(async (_workspaceId: string, userId: string) => {
    this.members = this.members.filter((m) => m.user.id !== userId)
  })
  deleteWorkspace = vi.fn(async (_workspaceId: string) => {})
  acceptInvitation = vi.fn(async (_token: string): Promise<{ workspace: SessionWorkspace }> => {
    const workspace = this.acceptResult ?? this.sessionValue?.workspaces[0]
    if (!workspace) throw new Error('invitation not found')
    return { workspace }
  })
  myInvitations: MyInvitation[] = []
  async listMyInvitations(): Promise<MyInvitation[]> {
    return this.myInvitations
  }
  acceptInvitationById = vi.fn(async (id: string): Promise<{ workspace: SessionWorkspace }> => {
    const inv = this.myInvitations.find((i) => i.id === id)
    if (!inv) throw new Error('invitation not found')
    const workspace: SessionWorkspace = this.acceptResult ?? {
      id: inv.workspace.id,
      orgId: 'org-1',
      name: inv.workspace.name,
      repoUrl: null,
      defaultBranch: 'main',
      role: inv.role,
    }
    this.myInvitations = this.myInvitations.filter((i) => i.id !== id)
    return { workspace }
  })
  declineInvitation = vi.fn(async (id: string) => {
    this.myInvitations = this.myInvitations.filter((i) => i.id !== id)
  })
  editors = {
    list: vi.fn(async (): Promise<Editor[]> => [
      { id: 'vscode', name: 'Visual Studio Code', installed: true },
      { id: 'cursor', name: 'Cursor', installed: false },
    ]),
    open: vi.fn(async (_editor: string, _path: string) => {}),
  }
  projects = {
    folders: {} as Record<string, string>,
    forDir: vi.fn(async (dir: string): Promise<string> => this.projects.folders[dir] ?? ''),
    recent: vi.fn(async (): Promise<RecentWorkspace[]> => []),
    inspectFolder: vi.fn(async (path: string): Promise<FolderInfo> => ({ root: path, remoteUrl: '', matches: [] })),
    cloneTo: vi.fn(async (_url: string, parentDir: string): Promise<FolderInfo> => ({ root: `${parentDir}/app`, remoteUrl: '', matches: [] })),
    link: vi.fn(async (_workspaceId: string, path: string): Promise<WorkspaceFolder> => ({ path, state: 'linked', branch: 'main' })),
    close: vi.fn(async (_workspaceId: string) => {}),
  }
  git = {
    listFiles: vi.fn(async () => ({ files: [] as string[], truncated: false })),
    tree: vi.fn(async (): Promise<GitFileNode> => ({ name: '', path: '', kind: 'dir', children: [{ name: 'src', path: 'src', kind: 'dir', children: [] }] })),
    file: vi.fn(async (path: string): Promise<GitFile> => ({ path, content: `contents of ${path}`, binary: false, size: 1, sha: 'sha-1' })),
    diff: vi.fn(async (): Promise<GitDiffLine[]> => []),
    status: vi.fn(async (): Promise<GitStatus> => ({ staged: [], unstaged: [], untracked: [], changes: [] })),
    folder: vi.fn(async (): Promise<WorkspaceFolder> => ({ path: '/repo', state: 'linked', branch: 'main' })),
    pickFolder: vi.fn(async (): Promise<string> => ''),
    link: vi.fn(async (path: string): Promise<WorkspaceFolder> => ({ path, state: 'linked', branch: 'main' })),
    clone: vi.fn(async (_url: string, parentDir: string): Promise<WorkspaceFolder> => ({ path: `${parentDir}/app`, state: 'linked', branch: 'main' })),
    sync: vi.fn(async (): Promise<GitSync> => ({ upstream: 'origin/main', ahead: 0, behind: 0, detached: false, hasRemote: true })),
    fetch: vi.fn(async () => {}),
    allBranches: vi.fn(async (): Promise<GitBranchRef[]> => [
      { name: 'main', remote: false, current: true },
      { name: 'develop', remote: false, current: false },
      { name: 'origin/feature-login', remote: true, current: false },
    ]),
    recentBranches: vi.fn(async (_limit: number): Promise<GitRecentBranch[]> => [
      { name: 'feature-login', remote: false, current: false, author: 'Ana', committedAt: '2026-01-01T00:00:00Z' },
      { name: 'main', remote: false, current: true, author: 'Fran', committedAt: '2025-12-31T00:00:00Z' },
    ]),
    compare: vi.fn(async (_base: string, _branch: string): Promise<PrCompare> => ({
      mergeBase: 'b'.repeat(40),
      headSha: 'a'.repeat(40),
      files: [{ path: 'src/login.ts', kind: 'modified', additions: 2, deletions: 1 }],
    })),
    defaultBase: vi.fn(async () => 'main'),
    isMerged: vi.fn(async (_headSha: string, _base: string) => false),
    schema: vi.fn(async (_stamp: string): Promise<DbSchemaRead> => ({
      stamp: 's1',
      unchanged: false,
      files: ['db/001.sql'],
      current: {
        tables: [
          { name: 'posts', source: 'db/001.sql', columns: [{ name: 'id', type: 'int', nullable: false, primaryKey: true }, { name: 'user_id', type: 'int', nullable: true, primaryKey: false }], foreignKeys: [{ columns: ['user_id'], refTable: 'users', refColumns: ['id'] }] },
          { name: 'users', source: 'db/001.sql', columns: [{ name: 'id', type: 'int', nullable: false, primaryKey: true }], foreignKeys: [] },
        ],
        warnings: [],
      },
      head: { tables: [{ name: 'users', source: 'db/001.sql', columns: [{ name: 'id', type: 'int', nullable: false, primaryKey: true }], foreignKeys: [] }], warnings: [] },
    })),
    checkout: vi.fn(async (name: string): Promise<WorkspaceFolder> => ({ path: '/repo', state: 'linked', branch: name.replace(/^origin\//, '') })),
    createBranch: vi.fn(async (name: string): Promise<WorkspaceFolder> => ({ path: '/repo', state: 'linked', branch: name })),
    pull: vi.fn(async () => {}),
    commit: vi.fn(async (_paths: string[], _message: string) => {}),
    push: vi.fn(async () => {}),
    branches: vi.fn(async () => ['main']),
    head: vi.fn(async () => 'sha-1'),
  }

  terminalRouter = createTerminalRouter()
  terminalClis: AgentClis = {
    failed: false,
    clis: [
      { id: 'claude', name: 'Claude Code', installed: true, installCommand: 'curl -fsSL https://claude.ai/install.sh | bash' },
      { id: 'codex', name: 'Codex', installed: false, installCommand: 'npm install -g @openai/codex' },
    ],
  }
  private terminalStates = new Set<(e: { id: string; state: 'working' | 'waiting' | '' }) => void>()
  private terminalSeq = 0
  private terminalWaiting = new Set<(waiting: { id: string; cli: string }) => void>()
  agentSessions = {
    modifiedDates: {} as Record<string, string>,
    modified: vi.fn(async (agent: string, id: string): Promise<string> => this.agentSessions.modifiedDates[`${agent}:${id}`] ?? '2000-01-01T00:00:00Z'),
    stored: [] as AgentSession[],
    list: vi.fn(async (): Promise<AgentSession[]> => this.agentSessions.stored),
  }
  terminal = {
    resume: vi.fn(async (_workspaceId: string, agent: string, _sessionId: string, dir: string, _cols: number, _rows: number): Promise<TerminalInfo> => ({ id: `term-${++this.terminalSeq}`, cli: agent, title: agent === 'claude' ? 'Claude Code' : 'Codex', active: true, worktree: dir })),
    supported: vi.fn(async () => true),
    clis: vi.fn(async (_refresh?: boolean) => this.terminalClis),
    open: vi.fn(async (_workspaceId: string, cli: string, _cols?: number, _rows?: number, task?: TerminalTask, worktree?: string): Promise<TerminalInfo> => {
      const name = this.terminalClis.clis.find((c) => c.id === cli)?.name
      // Same titles as the bridge: "#12 · Claude Code", or "#12" for a plain shell.
      const title = task ? (name ? `#${task.seq} · ${name}` : `#${task.seq}`) : (name ?? 'Shell')
      return { id: `term-${(this.terminalSeq += 1)}`, cli, title, active: false, ...(task ? { taskId: task.id } : {}), ...(worktree ? { worktree } : {}) }
    }),
    write: vi.fn((_id: string, _data: string) => {}),
    resize: vi.fn((_id: string, _cols: number, _rows: number) => {}),
    close: vi.fn(async (_id: string) => {}),
    list: vi.fn(async (): Promise<TerminalInfo[]> => []),
    onData: (id: string, cb: (b: Uint8Array) => void) => this.terminalRouter.onData(id, cb),
    onExit: (id: string, cb: (code: number) => void) => this.terminalRouter.onExit(id, cb),
    onState: (cb: (e: { id: string; state: 'working' | 'waiting' | '' }) => void) => { this.terminalStates.add(cb); return () => { this.terminalStates.delete(cb) } },
    emitState: (id: string, state: 'working' | 'waiting' | '') => this.terminalStates.forEach((cb) => cb({ id, state })),
    onWaiting: (cb: (waiting: { id: string; cli: string }) => void) => {
      this.terminalWaiting.add(cb)
      return () => void this.terminalWaiting.delete(cb)
    },
    emitWaiting: (id: string, cli: string) => this.terminalWaiting.forEach((cb) => cb({ id, cli })),
  }

  private notificationOpeners = new Set<(target: NotificationTarget) => void>()
  notifications = {
    notify: vi.fn(async (_title: string, _body: string, _target: NotificationTarget) => {}),
    onOpen: (cb: (target: NotificationTarget) => void) => {
      this.notificationOpeners.add(cb)
      return () => void this.notificationOpeners.delete(cb)
    },
  }
  private assignmentListeners = new Set<(assignment: Assignment) => void>()
  assignments = {
    /** What the local store holds; `unseen` answers with it. */
    stored: [] as Assignment[],
    unseen: vi.fn(async (): Promise<Assignment[]> => this.assignments.stored),
    see: vi.fn(async (_workspaceId: string, _taskId: string) => {}),
    check: vi.fn(() => {}),
    onNew: (cb: (assignment: Assignment) => void) => {
      this.assignmentListeners.add(cb)
      return () => void this.assignmentListeners.delete(cb)
    },
    emitNew: (assignment: Assignment) => this.assignmentListeners.forEach((cb) => cb(assignment)),
  }

  worktrees = {
    selected: {} as Record<string, string>,
    /** What `list` answers with; `create`, `remove` and `link` keep it current. */
    stored: [] as Worktree[],
    list: vi.fn(async (): Promise<Worktree[]> => this.worktrees.stored),
    create: vi.fn(async (input: WorktreeInput): Promise<Worktree> => {
      const made: Worktree = {
        path: `/repo.worktrees/${input.name}`,
        name: input.name,
        branch: input.branch,
        head: 'sha-1',
        main: false,
        ...(input.taskId ? { taskId: input.taskId } : {}),
      }
      this.worktrees.stored = [...this.worktrees.stored, made]
      return made
    }),
    rename: vi.fn(async (path: string, name: string) => {
      this.worktrees.stored = this.worktrees.stored.map((w) => (w.path === path ? { ...w, name } : w))
    }),
    link: vi.fn(async (path: string, taskId: string) => {
      this.worktrees.stored = this.worktrees.stored.map((w) => (w.path === path ? { ...w, taskId } : w))
    }),
    changes: vi.fn(async (_path: string): Promise<WorktreeChanges> => ({ uncommitted: 0, unpushed: 0, ignored: 0 })),
    remove: vi.fn(async (path: string, _force: boolean, _seen: number) => {
      this.worktrees.stored = this.worktrees.stored.filter((w) => w.path !== path)
    }),
    select: vi.fn(async (workspaceId: string, path: string) => { this.worktrees.selected[workspaceId] = path }),
  }

  /** A click on a macOS notification. */
  emitOpen(target: NotificationTarget) {
    this.notificationOpeners.forEach((cb) => cb(target))
  }

  /** Delivers ops as the server would: same ids, with a seq. */
  echo(ops: AnyOp[]) {
    this.handlers?.onOps(ops.map((op) => ({ ...op, seq: (this.seq += 1) })))
  }
}

type Holder = { __teamupFakeClient?: FakeClient }

/** The client the mocked '../client' module hands out. vi.resetModules() does not rerun a
 * vi.mock factory, so tests swap the instance here instead. */
export function currentFakeClient(): FakeClient {
  const g = globalThis as Holder
  return (g.__teamupFakeClient ??= new FakeClient())
}

export function installFakeClient(): FakeClient {
  const g = globalThis as Holder
  g.__teamupFakeClient = new FakeClient()
  return g.__teamupFakeClient
}

/** Factory for `vi.mock('../client', clientMockFactory)`. */
export async function clientMockFactory() {
  return {
    get client() {
      return currentFakeClient()
    },
  }
}

/**
 * `WorkspaceClient` backed by the Go services inside the Wails desktop app.
 *
 * Reads come from local SQLite through the bridge, so the window paints before any
 * network round-trip; writes go to the Go outbox and are drained by `SyncService`. Push
 * traffic arrives as Wails events rather than a socket this side owns.
 *
 * The method names and event names below are the contract with `desktop/internal/bridge`.
 */

import type { AnyOp } from '../domain/ops'
import type { Agent, OrgRole, Presence } from '../domain/types'
import type { AgentRunTarget, SummariesResponse, SummaryEvent } from '../types'
import { createTerminalRouter, decodeBase64 } from './terminalEvents'
import {
  ApiError,
  type AgentClis,
  type AgentSession,
  type AgentSessionPort,
  type AgentInput,
  type FolderInfo,
  type Invitation,
  type PendingInvitation,
  type ProjectPort,
  type Editor,
  type EditorPort,
  type RecentWorkspace,
  type SessionWorkspace,
  type WorkspaceInput,
  type WorkspacePatch,
  type OrgMember,
  type AuthMethod,
  type AuthProvider,
  type MyInvitation,
  type SignedOutReason,
  type ConnectionStatus,
  type GitDiffLine,
  type GitFile,
  type GitBranchRef,
  type GitRecentBranch,
  type DbSchemaRead,
  type PrCompare,
  type GitFileNode,
  type GitPort,
  type GitStatus,
  type GitSync,
  type PresenceInput,
  type Session,
  type SnapshotDTO,
  type SubscriptionHandlers,
  type Assignment,
  type AssignmentPort,
  type NotificationPort,
  type NotificationTarget,
  type Worktree,
  type WorktreeChanges,
  type WorktreePort,
  type TerminalInfo,
  type TerminalPort,
  type WorkspaceClient,
  type WorkspaceFolder,
} from './types'

type BridgeApi = {
  Session(): Promise<Session | null>
  SignIn(provider: string): Promise<Session>
  SignOut(): Promise<void>
  AuthMethods(): Promise<{ methods: AuthMethod[] }>
  EmailSend(email: string): Promise<void>
  EmailVerify(email: string, code: string, name: string): Promise<Session>
  CancelSignIn(): Promise<void>
  SignedOutReason(): Promise<SignedOutReason>
  ListMyInvitations(): Promise<{ invitations: MyInvitation[] | null }>
  AcceptInvitationByID(id: string): Promise<{ workspace: SessionWorkspace }>
  DeclineInvitation(id: string): Promise<void>
  Snapshot(workspaceId: string): Promise<SnapshotDTO>
  Mutate(workspaceId: string, opsJson: string): Promise<void>
  PublishPresence(workspaceId: string, presenceJson: string): Promise<void>
  Typing(workspaceId: string, threadId: string): Promise<void>
  Resume(workspaceId: string, lastSeq: number): Promise<void>
  GitListFiles(): Promise<{ files: string[]; truncated: boolean }>
  EditorList(): Promise<Editor[]>
  EditorOpen(editor: string, path: string): Promise<void>
  GitTree(ref: string): Promise<GitFileNode>
  GitFile(path: string, ref: string): Promise<GitFile>
  GitDiff(path: string, from: string, to: string): Promise<GitDiffLine[]>
  GitStatus(): Promise<GitStatus>
  GitBranches(): Promise<string[]>
  GitHead(): Promise<string>
  WorkspaceFolder(): Promise<WorkspaceFolder>
  OpenWorkspace(path: string): Promise<WorkspaceFolder>
  CloneWorkspace(url: string, parentDir: string): Promise<WorkspaceFolder>
  GitSync(): Promise<GitSync>
  GitFetch(): Promise<void>
  GitAllBranches(): Promise<GitBranchRef[]>
  GitRecentBranches(limit: number): Promise<GitRecentBranch[]>
  GitSchema(stamp: string): Promise<DbSchemaRead>
  GitCompare(base: string, branch: string): Promise<PrCompare>
  GitDefaultBase(): Promise<string>
  GitIsMerged(headSha: string, base: string): Promise<boolean>
  GitCheckout(name: string): Promise<WorkspaceFolder>
  GitCreateBranch(name: string): Promise<WorkspaceFolder>
  GitPull(): Promise<void>
  GitCommit(pathsJson: string, message: string): Promise<void>
  GitPush(): Promise<void>
  PickWorkspaceFolder(): Promise<string>
  ListMembers(orgId: string): Promise<{ members: OrgMember[] }>
  ListAgents(orgId: string): Promise<{ agents: Agent[] }>
  Summaries(workspaceId: string): Promise<SummariesResponse>
  AgentRunTarget(runId: string): Promise<AgentRunTarget | null>
  CreateAgent(orgId: string, inputJson: string): Promise<{ agent: Agent }>
  CreateWorkspace(inputJson: string): Promise<SessionWorkspace>
  UpdateWorkspace(workspaceId: string, patchJson: string): Promise<SessionWorkspace>
  ListWorkspaceMembers(workspaceId: string): Promise<{ members: OrgMember[] }>
  CreateInvitation(
    workspaceId: string,
    email: string,
    role: OrgRole,
  ): Promise<{ invitation: Invitation; token: string; emailSent: boolean }>
  ListInvitations(workspaceId: string): Promise<{ invitations: PendingInvitation[] }>
  RevokeInvitation(workspaceId: string, invitationId: string): Promise<void>
  AcceptInvitation(token: string): Promise<{ workspace: SessionWorkspace }>
  RecentWorkspaces(): Promise<RecentWorkspace[] | null>
  InspectFolder(path: string): Promise<FolderInfo>
  CloneTo(url: string, parentDir: string): Promise<FolderInfo>
  LinkWorkspace(workspaceId: string, path: string): Promise<WorkspaceFolder>
  CloseWorkspace(workspaceId: string): Promise<void>
  UpdateMember(workspaceId: string, userId: string, role: OrgRole): Promise<OrgMember>
  RemoveMember(workspaceId: string, userId: string): Promise<void>
  DeleteWorkspace(workspaceId: string): Promise<void>
  TerminalSupported(): Promise<boolean>
  AgentCLIs(refresh: boolean): Promise<AgentClis>
  WorkspaceForDir(dir: string): Promise<string>
  AgentSessionModified(agent: string, sessionId: string): Promise<string>
  TerminalResume(workspaceId: string, agent: string, sessionId: string, dir: string, cols: number, rows: number): Promise<TerminalInfo>
  AgentSessions(): Promise<AgentSession[]>
  TerminalOpen(workspaceId: string, cli: string, taskId: string, taskSeq: number, prompt: string, cols: number, rows: number, worktree: string): Promise<TerminalInfo>
  TerminalWrite(id: string, data: string): Promise<void>
  TerminalResize(id: string, cols: number, rows: number): Promise<void>
  TerminalClose(id: string): Promise<void>
  TerminalList(): Promise<TerminalInfo[]>
  Notify(title: string, body: string, targetJson: string): Promise<void>
  UnseenAssignments(): Promise<Assignment[]>
  SeeAssignment(workspaceId: string, taskId: string): Promise<void>
  CheckAssignments(): Promise<void>
  WorktreeList(): Promise<Worktree[]>
  WorktreeCreate(inputJson: string): Promise<Worktree>
  WorktreeRename(path: string, name: string): Promise<void>
  WorktreeLink(path: string, taskId: string): Promise<void>
  WorktreeChanges(path: string): Promise<WorktreeChanges>
  WorktreeRemove(path: string, force: boolean, seen: number): Promise<void>
  WorktreeSelect(workspaceId: string, path: string): Promise<void>
}

type WailsRuntime = {
  Events: {
    On(name: string, callback: (event: { data: unknown }) => void): () => void
  }
}

declare global {
  interface Window {
    teamup?: BridgeApi
    wails?: WailsRuntime
  }
}

export function hasBridge(): boolean {
  return typeof window !== 'undefined' && Boolean(window.teamup)
}

/** The Go side emits one value per event, which Wails delivers as `data` unchanged (the
 * ops and presence payloads are themselves arrays, so nothing may be unwrapped here). */
function payloadOf<T>(event: { data: unknown }): T {
  return event.data as T
}

/** Wails rejects a failed call with the Go error's JSON as `cause`; the Git screens need
 * its code, so turn it into an ApiError. */
export function bridgeError(err: unknown): unknown {
  let cause = (err as { cause?: unknown } | null)?.cause
  if (typeof cause === 'string') {
    try {
      cause = JSON.parse(cause)
    } catch {
      return err
    }
  }
  if (cause && typeof cause === 'object' && 'code' in cause && 'message' in cause) {
    return new ApiError(String(cause.code), String(cause.message))
  }
  return err
}

function viaBridge<T>(p: Promise<T>): Promise<T> {
  return p.catch((err) => {
    throw bridgeError(err)
  })
}

export class BridgeClient implements WorkspaceClient {
  readonly kind = 'bridge' as const

  private readonly api: BridgeApi

  constructor() {
    if (!window.teamup) throw new ApiError('internal', 'the desktop bridge is not available')
    this.api = window.teamup
    this.listenTerminal()
  }

  session(): Promise<Session | null> {
    return this.api.Session()
  }

  async authMethods(): Promise<AuthMethod[]> {
    return (await viaBridge(this.api.AuthMethods())).methods
  }

  signIn(provider: AuthProvider): Promise<Session> {
    // The Go side runs the loopback PKCE flow and opens the system browser.
    return viaBridge(this.api.SignIn(provider))
  }

  emailSend(email: string): Promise<void> {
    return viaBridge(this.api.EmailSend(email))
  }

  emailVerify(email: string, code: string, name = ''): Promise<Session> {
    return viaBridge(this.api.EmailVerify(email, code, name))
  }

  cancelSignIn(): Promise<void> {
    return viaBridge(this.api.CancelSignIn())
  }

  signedOutReason(): Promise<SignedOutReason> {
    return viaBridge(this.api.SignedOutReason())
  }

  onAuthExpired(cb: () => void): () => void {
    const runtime = window.wails
    if (!runtime) return () => {}
    return runtime.Events.On('auth:expired', () => cb())
  }

  signOut(): Promise<void> {
    return this.api.SignOut()
  }

  snapshot(workspaceId: string): Promise<SnapshotDTO> {
    return this.api.Snapshot(workspaceId)
  }

  async listMembers(orgId: string): Promise<OrgMember[]> {
    return (await this.api.ListMembers(orgId)).members
  }

  summaries(workspaceId: string): Promise<SummariesResponse> {
    return viaBridge(this.api.Summaries(workspaceId))
  }

  agentRunTarget(runId: string): Promise<AgentRunTarget | null> {
    return viaBridge(this.api.AgentRunTarget(runId))
  }

  onSummary(cb: (event: SummaryEvent) => void): () => void {
    const runtime = window.wails
    if (!runtime) return () => {}
    return runtime.Events.On('teamup:summary', (event) => {
      const payload = payloadOf<SummaryEvent>(event)
      if (payload) cb(payload)
    })
  }

  async listAgents(orgId: string): Promise<Agent[]> {
    return (await this.api.ListAgents(orgId)).agents
  }

  /** The Go side refetches the snapshot afterwards and emits a resync status. */
  async createAgent(orgId: string, input: AgentInput): Promise<Agent> {
    return (await this.api.CreateAgent(orgId, JSON.stringify(input))).agent
  }

  createWorkspace(input: WorkspaceInput): Promise<SessionWorkspace> {
    return viaBridge(this.api.CreateWorkspace(JSON.stringify(input)))
  }

  updateWorkspace(workspaceId: string, patch: WorkspacePatch): Promise<SessionWorkspace> {
    return viaBridge(this.api.UpdateWorkspace(workspaceId, JSON.stringify(patch)))
  }

  async listWorkspaceMembers(workspaceId: string): Promise<OrgMember[]> {
    return (await viaBridge(this.api.ListWorkspaceMembers(workspaceId))).members
  }

  createInvitation(
    workspaceId: string,
    email: string,
    role: OrgRole,
  ): Promise<{ invitation: Invitation; token: string; emailSent: boolean }> {
    return viaBridge(this.api.CreateInvitation(workspaceId, email, role))
  }

  async listInvitations(workspaceId: string): Promise<PendingInvitation[]> {
    return (await viaBridge(this.api.ListInvitations(workspaceId))).invitations
  }

  revokeInvitation(workspaceId: string, invitationId: string): Promise<void> {
    return viaBridge(this.api.RevokeInvitation(workspaceId, invitationId))
  }

  acceptInvitation(token: string): Promise<{ workspace: SessionWorkspace }> {
    return viaBridge(this.api.AcceptInvitation(token))
  }

  async listMyInvitations(): Promise<MyInvitation[]> {
    // Go returns null for an empty slice.
    return (await viaBridge(this.api.ListMyInvitations())).invitations ?? []
  }

  acceptInvitationById(id: string): Promise<{ workspace: SessionWorkspace }> {
    return viaBridge(this.api.AcceptInvitationByID(id))
  }

  declineInvitation(id: string): Promise<void> {
    return viaBridge(this.api.DeclineInvitation(id))
  }

  deleteWorkspace(workspaceId: string): Promise<void> {
    return viaBridge(this.api.DeleteWorkspace(workspaceId))
  }

  updateMember(workspaceId: string, userId: string, role: OrgRole): Promise<OrgMember> {
    return viaBridge(this.api.UpdateMember(workspaceId, userId, role))
  }

  removeMember(workspaceId: string, userId: string): Promise<void> {
    return viaBridge(this.api.RemoveMember(workspaceId, userId))
  }

  readonly editors: EditorPort = {
    list: () => viaBridge(this.api.EditorList()),
    open: (editor, path) => viaBridge(this.api.EditorOpen(editor, path)),
  }

  readonly projects: ProjectPort = {
    // Go returns null for an empty slice.
    forDir: (dir) => viaBridge(this.api.WorkspaceForDir(dir)),
    recent: async () => (await viaBridge(this.api.RecentWorkspaces())) ?? [],
    inspectFolder: (path) => viaBridge(this.api.InspectFolder(path)),
    cloneTo: (url, parentDir) => viaBridge(this.api.CloneTo(url, parentDir)),
    link: (workspaceId, path) => viaBridge(this.api.LinkWorkspace(workspaceId, path)),
    close: (workspaceId) => viaBridge(this.api.CloseWorkspace(workspaceId)),
  }

  async mutate(workspaceId: string, ops: AnyOp[]): Promise<void> {
    if (ops.length === 0) return
    await this.api.Mutate(workspaceId, JSON.stringify(ops))
  }

  subscribe(workspaceId: string, handlers: SubscriptionHandlers): () => void {
    const runtime = window.wails
    if (!runtime) {
      handlers.onStatus('error', 'the Wails runtime is not available')
      return () => {}
    }

    const offs = [
      runtime.Events.On('teamup:ops', (event) => handlers.onOps(payloadOf<AnyOp[]>(event) ?? [])),
      runtime.Events.On('teamup:presence', (event) =>
        handlers.onPresence(payloadOf<Presence[]>(event) ?? []),
      ),
      runtime.Events.On('teamup:typing', (event) => {
        const frame = payloadOf<{ threadId: string; actorId: string }>(event)
        if (frame) handlers.onTyping(frame.threadId, frame.actorId)
      }),
      runtime.Events.On('teamup:status', (event) => {
        const frame = payloadOf<{ status: ConnectionStatus; detail?: string; resync?: boolean; revoked?: boolean }>(event)
        if (!frame) return
        if (frame.revoked) handlers.onRevoked?.()
        if (frame.resync) handlers.onResync()
        handlers.onStatus(frame.status, frame.detail)
      }),
    ]

    // Hand the Go sync loop our high-water mark so it resumes instead of replaying.
    void this.api.Resume(workspaceId, handlers.lastSeq()).catch(() => {
      handlers.onStatus('error', 'could not start sync')
    })

    return () => {
      for (const off of offs) off()
    }
  }

  publishPresence(workspaceId: string, presence: PresenceInput): void {
    void this.api.PublishPresence(workspaceId, JSON.stringify(presence)).catch(() => {})
  }

  typing(workspaceId: string, threadId: string): void {
    void this.api.Typing(workspaceId, threadId).catch(() => {})
  }

  readonly git: GitPort = {
    listFiles: () => viaBridge(this.api.GitListFiles()),
    tree: (ref = '') => viaBridge(this.api.GitTree(ref)),
    file: (path, ref = '') => viaBridge(this.api.GitFile(path, ref)),
    diff: (path, from = '', to = '') => viaBridge(this.api.GitDiff(path, from, to)),
    status: () => viaBridge(this.api.GitStatus()),
    branches: () => viaBridge(this.api.GitBranches()),
    head: () => viaBridge(this.api.GitHead()),
    folder: () => viaBridge(this.api.WorkspaceFolder()),
    pickFolder: () => viaBridge(this.api.PickWorkspaceFolder()),
    link: (path) => viaBridge(this.api.OpenWorkspace(path)),
    clone: (url, parentDir) => viaBridge(this.api.CloneWorkspace(url, parentDir)),
    sync: () => viaBridge(this.api.GitSync()),
    fetch: () => viaBridge(this.api.GitFetch()),
    allBranches: () => viaBridge(this.api.GitAllBranches()),
    recentBranches: (limit) => viaBridge(this.api.GitRecentBranches(limit)),
    schema: (stamp) => viaBridge(this.api.GitSchema(stamp)),
    compare: (base, branch) => viaBridge(this.api.GitCompare(base, branch)),
    defaultBase: () => viaBridge(this.api.GitDefaultBase()),
    isMerged: (headSha, base) => viaBridge(this.api.GitIsMerged(headSha, base)),
    checkout: (name) => viaBridge(this.api.GitCheckout(name)),
    createBranch: (name) => viaBridge(this.api.GitCreateBranch(name)),
    pull: () => viaBridge(this.api.GitPull()),
    commit: (paths, message) => viaBridge(this.api.GitCommit(JSON.stringify(paths), message)),
    push: () => viaBridge(this.api.GitPush()),
  }

  private readonly terminalRouter = createTerminalRouter()
  private terminalEventsOn = false
  private readonly terminalStates = new Set<(e: { id: string; state: 'working' | 'waiting' | '' }) => void>()
  private readonly terminalWaiting = new Set<(waiting: { id: string; cli: string }) => void>()

  /** One listener per event for the app's lifetime; the router fans out by session id. */
  private listenTerminal() {
    if (this.terminalEventsOn || !window.wails) return
    this.terminalEventsOn = true
    window.wails.Events.On('terminal:data', (event) => {
      const frame = payloadOf<{ id: string; data: string }>(event)
      if (frame) this.terminalRouter.data(frame.id, decodeBase64(frame.data))
    })
    window.wails.Events.On('terminal:exit', (event) => {
      const frame = payloadOf<{ id: string; code: number }>(event)
      if (frame) this.terminalRouter.exit(frame.id, frame.code)
    })
    window.wails.Events.On('terminal:state', (event) => {
      const frame = payloadOf<{ id: string; state: 'working' | 'waiting' | '' }>(event)
      if (frame) this.terminalStates.forEach((cb) => cb(frame))
    })
    window.wails.Events.On('terminal:waiting', (event) => {
      const frame = payloadOf<{ id: string; cli: string }>(event)
      if (frame) this.terminalWaiting.forEach((cb) => cb(frame))
    })
  }

  readonly agentSessions: AgentSessionPort = { modified: (agent, id) => viaBridge(this.api.AgentSessionModified(agent, id)), list: async () => (await viaBridge(this.api.AgentSessions())) ?? [] }

  readonly terminal: TerminalPort = {
    resume: (workspaceId, agent, sessionId, dir, cols, rows) => { this.listenTerminal(); return viaBridge(this.api.TerminalResume(workspaceId, agent, sessionId, dir, cols, rows)) },
    supported: () => viaBridge(this.api.TerminalSupported()),
    clis: (refresh = false) => viaBridge(this.api.AgentCLIs(refresh)),
    open: (workspaceId, cli, cols, rows, task, worktree) => {
      this.listenTerminal()
      return viaBridge(this.api.TerminalOpen(workspaceId, cli, task?.id ?? '', task?.seq ?? 0, task?.prompt ?? '', cols, rows, worktree ?? ''))
    },
    write: (id, data) => void this.api.TerminalWrite(id, data).catch(() => {}),
    resize: (id, cols, rows) => void this.api.TerminalResize(id, cols, rows).catch(() => {}),
    close: async (id) => {
      await viaBridge(this.api.TerminalClose(id))
      this.terminalRouter.forget(id)
    },
    list: () => viaBridge(this.api.TerminalList()),
    onData: (id, cb) => this.terminalRouter.onData(id, cb),
    onExit: (id, cb) => this.terminalRouter.onExit(id, cb),
    onState: (cb) => { this.listenTerminal(); this.terminalStates.add(cb); return () => { this.terminalStates.delete(cb) } },
    onWaiting: (cb) => {
      this.listenTerminal()
      this.terminalWaiting.add(cb)
      return () => this.terminalWaiting.delete(cb)
    },
  }

  private readonly notificationOpeners = new Set<(target: NotificationTarget) => void>()
  private notificationEventsOn = false

  /** One listener for the app's lifetime, like listenTerminal. */
  private listenNotifications() {
    if (this.notificationEventsOn || !window.wails) return
    this.notificationEventsOn = true
    window.wails.Events.On('notification:open', (event) => {
      const target = payloadOf<NotificationTarget>(event)
      if (target) this.notificationOpeners.forEach((cb) => cb(target))
    })
  }

  readonly notifications: NotificationPort = {
    notify: (title, body, target) => viaBridge(this.api.Notify(title, body, JSON.stringify(target))),
    onOpen: (cb) => {
      this.listenNotifications()
      this.notificationOpeners.add(cb)
      return () => this.notificationOpeners.delete(cb)
    },
  }

  readonly worktrees: WorktreePort = {
    list: () => viaBridge(this.api.WorktreeList()),
    create: (input) => viaBridge(this.api.WorktreeCreate(JSON.stringify(input))),
    rename: (path, name) => viaBridge(this.api.WorktreeRename(path, name)),
    link: (path, taskId) => viaBridge(this.api.WorktreeLink(path, taskId)),
    changes: (path) => viaBridge(this.api.WorktreeChanges(path)),
    remove: (path, force, seen) => viaBridge(this.api.WorktreeRemove(path, force, seen)),
    select: (workspaceId, path) => viaBridge(this.api.WorktreeSelect(workspaceId, path)),
  }

  private readonly assignmentListeners = new Set<(assignment: Assignment) => void>()
  private assignmentEventsOn = false

  readonly assignments: AssignmentPort = {
    unseen: () => viaBridge(this.api.UnseenAssignments()),
    see: (workspaceId, taskId) => viaBridge(this.api.SeeAssignment(workspaceId, taskId)),
    check: () => void this.api.CheckAssignments().catch(() => {}),
    onNew: (cb) => {
      if (!this.assignmentEventsOn && window.wails) {
        this.assignmentEventsOn = true
        window.wails.Events.On('assignment:new', (event) => {
          const assignment = payloadOf<Assignment>(event)
          if (assignment) this.assignmentListeners.forEach((listener) => listener(assignment))
        })
      }
      this.assignmentListeners.add(cb)
      return () => this.assignmentListeners.delete(cb)
    },
  }
}

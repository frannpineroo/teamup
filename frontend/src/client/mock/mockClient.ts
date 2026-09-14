/**
 * In-memory `WorkspaceClient`.
 *
 * It is not a stub that returns fixtures: it holds authoritative state, assigns oplog
 * sequence numbers, enforces the same thread visibility rule as the server, echoes ops to
 * every subscriber, and plays the part of the agent runtime. That makes it a faithful
 * stand-in for the backend, which is what lets `npm run dev` work with no infrastructure
 * and what lets the store be tested without a network.
 */

import { applyOp } from '../../domain/apply'
import { localId, makeOp, nowIso, type AnyOp } from '../../domain/ops'
import { fromSnapshot } from '../../domain/snapshot'
import type { Entities, Id, Presence, User } from '../../domain/types'
import { canSeeThread, viewerFor } from '../../domain/visibility'
import { ApiError, type AuthProvider, type PresenceInput, type Session, type SnapshotDTO, type SubscriptionHandlers, type WorkspaceClient } from '../types'
import { simulateAgentReply } from './agentReply'
import {
  buildMockPresence,
  buildMockSnapshot,
  MOCK_DEFAULT_USER_ID,
  MOCK_WORKSPACE_ID,
} from './fixtures/toSnapshot'
import { createMockGit } from './mockGit'

const SESSION_KEY = 'teamup.mock.session'
const AGENT_REPLY_DELAY_MS = 900
const PEER_TICK_MS = 6000
const PRESENCE_TTL_MS = 15_000

type Subscriber = {
  id: string
  handlers: SubscriptionHandlers
}

function readStoredUserId(): Id | null {
  try {
    return window.localStorage.getItem(SESSION_KEY)
  } catch {
    return null
  }
}

function storeUserId(id: Id | null): void {
  try {
    if (id) window.localStorage.setItem(SESSION_KEY, id)
    else window.localStorage.removeItem(SESSION_KEY)
  } catch {
    // Private browsing or a locked-down profile: the session simply will not persist.
  }
}

export class MockClient implements WorkspaceClient {
  readonly kind = 'mock' as const
  readonly git = createMockGit()

  private state: Entities
  private seq = 0
  private readonly log: AnyOp[] = []
  private presence = new Map<Id, Presence>()
  private subscribers = new Map<string, Subscriber>()
  private currentUserId: Id | null = null
  private peerTimer: number | null = null
  private peerCursor = 0

  constructor() {
    this.state = fromSnapshot(buildMockSnapshot())
    for (const entry of buildMockPresence()) this.presence.set(entry.actorId, entry)
    this.currentUserId = readStoredUserId()
  }

  // --- auth -----------------------------------------------------------------

  async session(): Promise<Session | null> {
    if (!this.currentUserId) return null
    const user = this.state.users[this.currentUserId]
    if (!user) return null
    return this.sessionFor(user)
  }

  async signIn(_provider: AuthProvider): Promise<Session> {
    // A real provider round-trip cannot happen in the browser sandbox, so the mock signs
    // in the fixture's default user. Provider choice is recorded nowhere on purpose.
    return this.devSignInAs(MOCK_DEFAULT_USER_ID)
  }

  async signOut(): Promise<void> {
    this.currentUserId = null
    storeUserId(null)
    this.stopPeerSimulation()
  }

  /** Dev affordance: impersonate a fixture user to exercise the visibility rules. */
  async devSignInAs(userId: Id): Promise<Session> {
    const user = this.state.users[userId]
    if (!user) throw new ApiError('not_found', `no such fixture user: ${userId}`)
    this.currentUserId = userId
    storeUserId(userId)
    return this.sessionFor(user)
  }

  devUsers(): User[] {
    return Object.values(this.state.users)
  }

  private sessionFor(user: User): Session {
    const membership = this.state.orgMemberships.find((m) => m.userId === user.id)
    const role = membership?.role ?? 'member'
    return {
      user,
      orgs: [{ ...this.state.org, role }],
      workspaces: [{ ...this.state.workspace, role }],
    }
  }

  private requireUser(): Id {
    if (!this.currentUserId) throw new ApiError('unauthorized', 'not signed in')
    return this.currentUserId
  }

  // --- reads ----------------------------------------------------------------

  async snapshot(workspaceId: string): Promise<SnapshotDTO> {
    const userId = this.requireUser()
    if (workspaceId !== MOCK_WORKSPACE_ID) {
      throw new ApiError('not_found', `no such workspace: ${workspaceId}`)
    }
    return this.serializeFor(userId)
  }

  /** Serializes state the way the server does: flat arrays, filtered by visibility. */
  private serializeFor(userId: Id): SnapshotDTO {
    const s = this.state
    const viewer = viewerFor(s, userId)
    const visibleThreads = Object.values(s.threads).filter((t) => canSeeThread(s, t, viewer))
    const visibleIds = new Set(visibleThreads.map((t) => t.id))

    return {
      seq: this.seq,
      org: s.org,
      workspace: s.workspace,
      users: Object.values(s.users),
      agents: Object.values(s.agents),
      orgMemberships: s.orgMemberships,
      workspaceMemberIds: s.workspaceMemberIds,
      tasks: Object.values(s.tasks),
      taskAssignees: Object.values(s.assigneesByTask).flat(),
      checklistItems: Object.values(s.checklistItems),
      taskFiles: Object.entries(s.filesByTask).flatMap(([taskId, paths]) =>
        paths.map((filePath) => ({ taskId, filePath })),
      ),
      taskChanges: Object.values(s.changesByTask).flat(),
      taskTests: Object.values(s.testsByTask).flat(),
      pullRequests: Object.values(s.pullRequests),
      threads: visibleThreads,
      threadParticipants: Object.values(s.participantsByThread)
        .flat()
        .filter((p) => visibleIds.has(p.threadId)),
      threadContexts: Object.values(s.contextsByThread)
        .flat()
        .filter((c) => visibleIds.has(c.threadId)),
      chatConfigs: Object.values(s.chatConfigs).filter((c) => visibleIds.has(c.threadId)),
      messages: Object.values(s.messages).filter((m) => visibleIds.has(m.threadId)),
      threadReads: Object.values(s.readsByThread)
        .flat()
        .filter((r) => visibleIds.has(r.threadId)),
      events: s.events,
      reviewDecisions: s.reviewDecisions,
      integrations: s.integrations,
    }
  }

  // --- writes ---------------------------------------------------------------

  async mutate(workspaceId: string, ops: AnyOp[]): Promise<void> {
    const userId = this.requireUser()
    if (workspaceId !== MOCK_WORKSPACE_ID) {
      throw new ApiError('not_found', `no such workspace: ${workspaceId}`)
    }

    const accepted: AnyOp[] = []
    for (const op of ops) {
      // Idempotency by op id, same as the server: a replayed op is not a second write.
      if (this.log.some((existing) => existing.id === op.id)) continue
      this.authorize(userId, op)
      this.seq += 1
      const sequenced: AnyOp = { ...op, seq: this.seq, actorId: op.actorId || userId }
      this.state = applyOp(this.state, sequenced)
      this.log.push(sequenced)
      accepted.push(sequenced)
    }
    if (accepted.length === 0) return

    this.broadcastOps(accepted)
    for (const op of accepted) this.maybeScheduleAgentReply(op)
  }

  private authorize(userId: Id, op: AnyOp): void {
    const viewer = viewerFor(this.state, userId)
    const threadId =
      op.op === 'message.create'
        ? (op.payload as { threadId: Id }).threadId
        : op.entityType === 'thread'
          ? op.entityId
          : null
    if (!threadId || op.op === 'thread.create') return
    const thread = this.state.threads[threadId]
    if (!thread) throw new ApiError('not_found', `no such thread: ${threadId}`)
    if (!canSeeThread(this.state, thread, viewer)) {
      throw new ApiError('forbidden', 'you cannot write to that thread')
    }
  }

  // --- subscription ---------------------------------------------------------

  subscribe(_workspaceId: string, handlers: SubscriptionHandlers): () => void {
    const id = localId('sub')
    this.subscribers.set(id, { id, handlers })

    handlers.onStatus('live')
    handlers.onPresence(this.livePresence())
    this.startPeerSimulation()

    return () => {
      this.subscribers.delete(id)
      if (this.subscribers.size === 0) this.stopPeerSimulation()
    }
  }

  publishPresence(_workspaceId: string, input: PresenceInput): void {
    const userId = this.currentUserId
    if (!userId) return
    const entry: Presence = {
      workspaceId: MOCK_WORKSPACE_ID,
      actorId: userId,
      actorKind: 'user',
      state: input.state,
      activity: input.activity,
      progress: input.progress ?? null,
      currentTaskId: input.currentTaskId ?? null,
      filePath: input.filePath ?? null,
      updatedAt: nowIso(),
    }
    this.presence.set(userId, entry)
    this.state = { ...this.state, presence: { ...this.state.presence, [userId]: entry } }
    this.emit((h) => h.onPresence([entry]))
  }

  typing(_workspaceId: string, threadId: string): void {
    const userId = this.currentUserId
    if (!userId) return
    this.emit((h) => h.onTyping(threadId, userId))
  }

  private broadcastOps(ops: AnyOp[]): void {
    this.emit((h) => h.onOps(ops))
  }

  private emit(fn: (handlers: SubscriptionHandlers) => void): void {
    // Deferred so a subscriber's reducer never runs inside the caller's dispatch.
    const targets = [...this.subscribers.values()]
    window.setTimeout(() => {
      for (const sub of targets) {
        if (this.subscribers.has(sub.id)) fn(sub.handlers)
      }
    }, 0)
  }

  private livePresence(): Presence[] {
    const cutoff = Date.now() - PRESENCE_TTL_MS
    return [...this.presence.values()].filter((p) => Date.parse(p.updatedAt) >= cutoff || p.actorKind === 'agent')
  }

  // --- agent simulation -----------------------------------------------------

  private maybeScheduleAgentReply(op: AnyOp): void {
    if (op.op !== 'message.create') return
    const payload = op.payload as { threadId: Id; body: string }
    const thread = this.state.threads[payload.threadId]
    if (!thread) return

    const agentId =
      this.state.chatConfigs[thread.id]?.agentId ??
      (this.state.participantsByThread[thread.id] ?? []).find((p) => p.actorKind === 'agent')?.actorId
    if (!agentId) return
    if (op.actorKind === 'agent') return

    window.setTimeout(() => {
      const body = simulateAgentReply(this.state, thread.id, agentId, payload.body)
      const reply = makeOp(
        { actorId: agentId, actorKind: 'agent', clientId: 'mock-agent' },
        'message.create',
        localId('msg'),
        { threadId: thread.id, body, authorKind: 'agent' },
      )
      this.seq += 1
      const sequenced = { ...reply, seq: this.seq }
      this.state = applyOp(this.state, sequenced)
      this.log.push(sequenced)
      this.broadcastOps([sequenced])
    }, AGENT_REPLY_DELAY_MS)
  }

  /**
   * Stands in for teammates and agents being alive on the other side of the socket. The
   * prototype faked this by rewriting the activity feed on a timer; this pushes presence
   * frames instead, which is the same shape the real hub sends.
   */
  private startPeerSimulation(): void {
    if (this.peerTimer !== null) return
    this.peerTimer = window.setInterval(() => {
      const peers = [...Object.values(this.state.agents), ...Object.values(this.state.users)].filter(
        (actor) => actor.id !== this.currentUserId,
      )
      if (peers.length === 0) return
      const actor = peers[this.peerCursor % peers.length]
      this.peerCursor += 1

      const existing = this.presence.get(actor.id)
      if (!existing) return
      const task = existing.currentTaskId ? this.state.tasks[existing.currentTaskId] : undefined
      const next: Presence = {
        ...existing,
        activity: task ? nextActivity(existing.activity, task.title) : existing.activity,
        progress:
          existing.actorKind === 'agent' && existing.progress != null
            ? Math.min(99, existing.progress + 1)
            : existing.progress,
        updatedAt: nowIso(),
      }
      this.presence.set(actor.id, next)
      this.state = { ...this.state, presence: { ...this.state.presence, [actor.id]: next } }
      this.emit((h) => h.onPresence([next]))
    }, PEER_TICK_MS)
  }

  private stopPeerSimulation(): void {
    if (this.peerTimer === null) return
    window.clearInterval(this.peerTimer)
    this.peerTimer = null
  }
}

function nextActivity(current: string, taskTitle: string): string {
  if (current.startsWith('Working on')) return `Reviewing ${taskTitle}`
  if (current.startsWith('Reviewing')) return `Working on ${taskTitle}`
  return current
}

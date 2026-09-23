/**
 * `WorkspaceClient` over the real server: `fetch` for reads and writes, a WebSocket for
 * live traffic, with reconnect, gap replay and an HTTP fallback when the socket is down.
 */

import type { AnyOp } from '../domain/ops'
import type { Agent, Org, OrgRole, Presence, User } from '../domain/types'
import {
  ApiError,
  type AgentInput,
  type Invitation,
  type OrgMember,
  type AuthProvider,
  type ConnectionStatus,
  type GitDiffLine,
  type GitFile,
  type GitFileNode,
  type GitPort,
  type GitStatus,
  type PresenceInput,
  type Session,
  type SnapshotDTO,
  type SubscriptionHandlers,
  type WorkspaceClient,
} from './types'

const REFRESH_KEY = 'teamup.refresh'
const PRESENCE_INTERVAL_MS = 5000
const PING_INTERVAL_MS = 20_000
const MAX_BACKOFF_MS = 30_000

type TokenBundle = { accessToken: string; expiresAt: number; refreshToken: string }

function jitter(ms: number): number {
  return Math.round(ms * (0.7 + Math.random() * 0.6))
}

export class HttpClient implements WorkspaceClient {
  readonly kind = 'http' as const

  private tokens: TokenBundle | null = null
  private refreshInFlight: Promise<TokenBundle> | null = null
  private socket: WebSocket | null = null
  private handlers: SubscriptionHandlers | null = null
  private timers: number[] = []
  private attempt = 0
  private closed = false
  private activeWorkspaceId: string | null = null
  private lastPresence: PresenceInput | null = null

  private readonly baseUrl: string

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl
  }

  // --- auth -----------------------------------------------------------------

  async session(): Promise<Session | null> {
    const refreshToken = this.storedRefreshToken()
    if (!refreshToken && !this.tokens) return null
    try {
      await this.accessToken()
      return await this.get<Session>('/v1/me')
    } catch (err) {
      if (err instanceof ApiError && err.code === 'unauthorized') {
        this.clearTokens()
        return null
      }
      throw err
    }
  }

  async signIn(provider: AuthProvider): Promise<Session> {
    // The contract restricts OAuth redirects to `127.0.0.1` loopback, which is a desktop
    // capability. A browser build therefore signs in through the server's dev endpoint;
    // giving the browser a real OAuth redirect means allow-listing a web origin
    // server-side, which is deliberately not part of this phase.
    const body = await this.request<{ accessToken: string; expiresIn: number; refreshToken: string; user: User }>(
      'POST',
      '/v1/auth/dev-login',
      { userId: undefined, provider },
      { anonymous: true },
    )
    this.setTokens(body)
    return this.get<Session>('/v1/me')
  }

  async signOut(): Promise<void> {
    const refreshToken = this.storedRefreshToken()
    if (refreshToken) {
      await this.request('POST', '/v1/auth/logout', { refreshToken }, { anonymous: true }).catch(() => {})
    }
    this.clearTokens()
    this.disconnect()
  }

  private storedRefreshToken(): string | null {
    if (this.tokens) return this.tokens.refreshToken
    try {
      return window.localStorage.getItem(REFRESH_KEY)
    } catch {
      return null
    }
  }

  private setTokens(body: { accessToken: string; expiresIn: number; refreshToken: string }): void {
    this.tokens = {
      accessToken: body.accessToken,
      refreshToken: body.refreshToken,
      // Refresh a minute early so a request never races the expiry.
      expiresAt: Date.now() + Math.max(0, body.expiresIn - 60) * 1000,
    }
    try {
      window.localStorage.setItem(REFRESH_KEY, body.refreshToken)
    } catch {
      // Non-persistent session; the user will sign in again next load.
    }
  }

  private clearTokens(): void {
    this.tokens = null
    try {
      window.localStorage.removeItem(REFRESH_KEY)
    } catch {
      // nothing to clear
    }
  }

  /** Single-flight refresh: concurrent callers await one round-trip, not N. */
  private async accessToken(): Promise<string> {
    if (this.tokens && this.tokens.expiresAt > Date.now()) return this.tokens.accessToken
    if (!this.refreshInFlight) {
      const refreshToken = this.storedRefreshToken()
      if (!refreshToken) throw new ApiError('unauthorized', 'no refresh token')
      this.refreshInFlight = this.request<{
        accessToken: string
        expiresIn: number
        refreshToken: string
      }>('POST', '/v1/auth/token', { grantType: 'refresh_token', refreshToken }, { anonymous: true })
        .then((body) => {
          this.setTokens(body)
          return this.tokens as TokenBundle
        })
        .finally(() => {
          this.refreshInFlight = null
        })
    }
    const bundle = await this.refreshInFlight
    return bundle.accessToken
  }

  // --- transport ------------------------------------------------------------

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: { anonymous?: boolean } = {},
  ): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (!opts.anonymous) headers.authorization = `Bearer ${await this.accessToken()}`

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })

    if (res.status === 204) return undefined as T
    const text = await res.text()
    const parsed = text ? (JSON.parse(text) as unknown) : null

    if (!res.ok) {
      const error = (parsed as { error?: { code?: string; message?: string } } | null)?.error
      throw new ApiError(error?.code ?? 'internal', error?.message ?? res.statusText, res.status)
    }
    return parsed as T
  }

  private get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path)
  }

  // --- reads / writes -------------------------------------------------------

  snapshot(workspaceId: string): Promise<SnapshotDTO> {
    return this.get<SnapshotDTO>(`/v1/workspaces/${encodeURIComponent(workspaceId)}/snapshot`)
  }

  // --- org administration -------------------------------------------------------

  async listMembers(orgId: string): Promise<OrgMember[]> {
    return (await this.get<{ members: OrgMember[] }>(`/v1/orgs/${encodeURIComponent(orgId)}/members`)).members
  }

  async listAgents(orgId: string): Promise<Agent[]> {
    return (await this.get<{ agents: Agent[] }>(`/v1/orgs/${encodeURIComponent(orgId)}/agents`)).agents
  }

  /** Agents are not ops, so the store reloads the snapshot to see the new one. */
  async createAgent(orgId: string, input: AgentInput): Promise<Agent> {
    const { agent } = await this.request<{ agent: Agent }>('POST', `/v1/orgs/${encodeURIComponent(orgId)}/agents`, input)
    this.handlers?.onResync()
    return agent
  }

  createInvitation(orgId: string, email: string, role: OrgRole): Promise<{ invitation: Invitation; token: string }> {
    return this.request('POST', `/v1/orgs/${encodeURIComponent(orgId)}/invitations`, { email, role })
  }

  acceptInvitation(token: string): Promise<{ org: Org; role: OrgRole }> {
    return this.request('POST', '/v1/invitations/accept', { token })
  }

  async mutate(workspaceId: string, ops: AnyOp[]): Promise<void> {
    if (ops.length === 0) return
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: 'mutate', ops }))
      return
    }
    await this.request('POST', `/v1/workspaces/${encodeURIComponent(workspaceId)}/mutations`, {
      clientId: this.clientId(),
      ops,
    })
  }

  private clientId(): string {
    return 'web'
  }

  // --- live channel ---------------------------------------------------------

  subscribe(workspaceId: string, handlers: SubscriptionHandlers): () => void {
    this.handlers = handlers
    this.activeWorkspaceId = workspaceId
    this.closed = false
    void this.connect(workspaceId)

    const presenceTimer = window.setInterval(() => {
      if (this.lastPresence) this.publishPresence(workspaceId, this.lastPresence)
    }, PRESENCE_INTERVAL_MS)
    this.timers.push(presenceTimer)

    return () => {
      this.closed = true
      this.disconnect()
    }
  }

  private status(status: ConnectionStatus, detail?: string): void {
    this.handlers?.onStatus(status, detail)
  }

  private async connect(workspaceId: string): Promise<void> {
    if (this.closed) return
    this.status('connecting')
    let token: string
    try {
      token = await this.accessToken()
    } catch {
      this.status('error', 'not signed in')
      return
    }

    const url = new URL(`${this.baseUrl}/v1/workspaces/${encodeURIComponent(workspaceId)}/stream`)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.searchParams.set('accessToken', token)

    const socket = new WebSocket(url.toString())
    this.socket = socket

    socket.onopen = () => {
      this.attempt = 0
      socket.send(
        JSON.stringify({
          type: 'hello',
          clientId: this.clientId(),
          lastSeq: this.handlers?.lastSeq() ?? 0,
        }),
      )
      const ping = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' }))
      }, PING_INTERVAL_MS)
      this.timers.push(ping)
    }

    socket.onmessage = (event) => this.onFrame(event.data)

    socket.onclose = () => {
      this.socket = null
      if (this.closed) return
      this.status('offline')
      this.attempt += 1
      const wait = jitter(Math.min(MAX_BACKOFF_MS, 500 * 2 ** Math.min(this.attempt, 6)))
      const retry = window.setTimeout(() => void this.connect(workspaceId), wait)
      this.timers.push(retry)
    }

    socket.onerror = () => this.status('error', 'socket error')
  }

  private onFrame(raw: unknown): void {
    if (typeof raw !== 'string') return
    let frame: Record<string, unknown>
    try {
      frame = JSON.parse(raw) as Record<string, unknown>
    } catch {
      return
    }

    switch (frame.type) {
      case 'welcome':
        this.status(frame.missed ? 'syncing' : 'live')
        this.handlers?.onPresence((frame.presence as Presence[]) ?? [])
        if (frame.resync) this.handlers?.onResync()
        break
      case 'ops':
        this.handlers?.onOps((frame.ops as AnyOp[]) ?? [])
        this.status('live')
        break
      case 'ack':
        this.handlers?.onOps([])
        break
      case 'presence':
        this.handlers?.onPresence((frame.entries as Presence[]) ?? [])
        break
      case 'typing':
        this.handlers?.onTyping(frame.threadId as string, frame.actorId as string)
        break
      case 'error':
        this.status('error', frame.message as string)
        break
      default:
        break
    }
  }

  publishPresence(_workspaceId: string, presence: PresenceInput): void {
    this.lastPresence = presence
    if (this.socket?.readyState !== WebSocket.OPEN) return
    this.socket.send(JSON.stringify({ type: 'presence', ...presence }))
  }

  typing(_workspaceId: string, threadId: string): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return
    this.socket.send(JSON.stringify({ type: 'typing', threadId }))
  }

  private disconnect(): void {
    for (const timer of this.timers) {
      window.clearTimeout(timer)
      window.clearInterval(timer)
    }
    this.timers = []
    this.socket?.close()
    this.socket = null
    this.activeWorkspaceId = null
  }

  // --- git ------------------------------------------------------------------

  /**
   * A browser has no clone to read, so git data comes from the server's cached view.
   * The desktop bridge is the implementation that reads a real working tree.
   */
  readonly git: GitPort = {
    tree: (ref) =>
      this.get<GitFileNode>(this.gitPath('tree', ref ? { ref } : undefined)),
    file: (path, ref) => this.get<GitFile>(this.gitPath('file', { path, ...(ref ? { ref } : {}) })),
    diff: (path, from, to) =>
      this.get<GitDiffLine[]>(
        this.gitPath('diff', { path, ...(from ? { from } : {}), ...(to ? { to } : {}) }),
      ),
    status: () => this.get<GitStatus>(this.gitPath('status')),
    branches: () => this.get<string[]>(this.gitPath('branches')),
    head: () => this.get<string>(this.gitPath('head')),
  }

  private gitPath(kind: string, params?: Record<string, string>): string {
    const workspaceId = this.activeWorkspaceId ?? ''
    const query = params ? `?${new URLSearchParams(params).toString()}` : ''
    return `/v1/workspaces/${encodeURIComponent(workspaceId)}/git/${kind}${query}`
  }
}

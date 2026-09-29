/** In-memory WorkspaceClient for tests only. Starts empty; tests fill it. */
import { vi } from 'vitest'
import type {
  GitDiffLine,
  GitFile,
  GitFileNode,
  GitStatus,
  AgentInput,
  Invitation,
  OrgMember,
  PresenceInput,
  Session,
  SnapshotDTO,
  SubscriptionHandlers,
  WorkspaceClient,
  WorkspaceFolder,
} from '../client/types'
import type { AnyOp } from '../domain/ops'
import type { Agent, Org, OrgRole } from '../domain/types'
import { session, snapshotDTO } from './builders'

export class FakeClient implements WorkspaceClient {
  readonly kind = 'bridge' as const
  sessionValue: Session | null = session()
  snapshotValue: SnapshotDTO = snapshotDTO()
  mutated: AnyOp[][] = []
  presence: PresenceInput[] = []
  handlers: SubscriptionHandlers | null = null
  private seq = 0

  async session() {
    return this.sessionValue
  }
  async signIn() {
    return this.sessionValue ?? session()
  }
  async signOut() {}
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
  async createAgent(orgId: string, input: AgentInput): Promise<Agent> {
    return { id: 'agent-new', orgId, initials: '', ...input }
  }
  async createInvitation(orgId: string, email: string, role: OrgRole): Promise<{ invitation: Invitation; token: string }> {
    return {
      invitation: { id: 'inv-1', orgId, email, role, invitedBy: 'user-1', expiresAt: '', acceptedAt: null, acceptedBy: null, createdAt: '' },
      token: 'token-1',
    }
  }
  async acceptInvitation(_token: string): Promise<{ org: Org; role: OrgRole }> {
    return { org: this.snapshotValue.org, role: 'member' }
  }
  git = {
    tree: vi.fn(async (): Promise<GitFileNode> => ({ name: '', path: '', kind: 'dir', children: [{ name: 'src', path: 'src', kind: 'dir', children: [] }] })),
    file: vi.fn(async (path: string): Promise<GitFile> => ({ path, content: `contents of ${path}`, binary: false, size: 1, sha: 'sha-1' })),
    diff: vi.fn(async (): Promise<GitDiffLine[]> => []),
    status: vi.fn(async (): Promise<GitStatus> => ({ staged: [], unstaged: [], untracked: [], changes: [] })),
    folder: vi.fn(async (): Promise<WorkspaceFolder> => ({ path: '/repo', state: 'linked', branch: 'main' })),
    pickFolder: vi.fn(async (): Promise<string> => ''),
    link: vi.fn(async (path: string): Promise<WorkspaceFolder> => ({ path, state: 'linked', branch: 'main' })),
    clone: vi.fn(async (_url: string, parentDir: string): Promise<WorkspaceFolder> => ({ path: `${parentDir}/app`, state: 'linked', branch: 'main' })),
    branches: vi.fn(async () => ['main']),
    head: vi.fn(async () => 'sha-1'),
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

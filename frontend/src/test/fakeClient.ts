/** In-memory WorkspaceClient for tests only. Starts empty; tests fill it. */
import { vi } from 'vitest'
import type {
  GitDiffLine,
  GitFile,
  GitFileNode,
  GitStatus,
  PresenceInput,
  Session,
  SnapshotDTO,
  SubscriptionHandlers,
  WorkspaceClient,
} from '../client/types'
import type { AnyOp } from '../domain/ops'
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
  typing(_workspaceId: string, _threadId: string) {}
  git = {
    tree: vi.fn(async (): Promise<GitFileNode> => ({ name: '', path: '', kind: 'dir', children: [{ name: 'src', path: 'src', kind: 'dir', children: [] }] })),
    file: vi.fn(async (path: string): Promise<GitFile> => ({ path, content: `contents of ${path}`, binary: false, size: 1, sha: 'sha-1' })),
    diff: vi.fn(async (): Promise<GitDiffLine[]> => []),
    status: vi.fn(async (): Promise<GitStatus> => ({ staged: [], unstaged: [], untracked: [] })),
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

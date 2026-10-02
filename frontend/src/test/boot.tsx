/** Boots a real WorkspaceProvider against the FakeClient of the mocked '../client' module. */
import { act, render, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, vi } from 'vitest'
import type { SnapshotDTO } from '../client/types'
import type { OrgRole } from '../domain/types'
import type { SessionApi } from '../store/session'
import type { useWorkspace as UseWorkspace } from '../store/workspace'
import { session, snapshotDTO } from './builders'
import type { FakeClient } from './fakeClient'

export type Store = ReturnType<typeof UseWorkspace>

export function Probe({ useWorkspace, onReady }: { useWorkspace: typeof UseWorkspace; onReady: (store: Store) => void }) {
  const store = useWorkspace()
  onReady(store)
  return (
    <div>
      <span data-testid="workspace-name">{store.workspace.name}</span>
      <span data-testid="task-count">{store.workspace.tasks.length}</span>
      <span data-testid="current-user">{store.currentUser.name}</span>
    </div>
  )
}

/** Fresh module graph per call, so each test gets its own FakeClient. */
export async function freshClient(): Promise<FakeClient> {
  vi.resetModules()
  const { installFakeClient } = await import('./fakeClient')
  return installFakeClient()
}

export async function bootWorkspace(
  overrides: Partial<SnapshotDTO> = {},
  child?: ReactNode | (() => Promise<ReactNode>),
  opts: { role?: OrgRole; memberId?: string; client?: FakeClient } = {},
) {
  // A test that prepares its client first passes it in; the module graph is already fresh.
  const client = opts.client ?? (await freshClient())
  client.sessionValue = session('user-1', opts.role ?? 'owner')
  client.snapshotValue = snapshotDTO(overrides)
  const { WorkspaceProvider, useWorkspace } = await import('../store/workspace')
  const { SessionCtx } = await import('../store/session')
  // A project screen of a session whose actions only record calls.
  const sessionApi: SessionApi = {
    session: client.sessionValue,
    screen: { kind: 'project', id: client.sessionValue.workspaces[0].id },
    notice: null,
    openProject: vi.fn(),
    goHome: vi.fn(),
    lost: vi.fn(),
    refresh: vi.fn(async () => client.sessionValue!),
    clearNotice: vi.fn(),
  }
  // Views must come from the same module graph as the provider, so import them after the reset.
  const content = typeof child === 'function' ? await child() : child
  let latest: Store | null = null
  const view = render(
    <SessionCtx.Provider value={sessionApi}>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        {content}
      </WorkspaceProvider>
    </SessionCtx.Provider>,
  )
  await waitFor(() => expect(latest).not.toBeNull())
  if (opts.memberId) {
    const id = opts.memberId
    await act(() => (latest as Store).dispatch({ type: 'open-member', id }))
  }
  return {
    get store() {
      return latest as Store
    },
    client,
    sessionApi,
    unmount: view.unmount,
  }
}

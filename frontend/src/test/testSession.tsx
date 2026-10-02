/** A session around a WorkspaceProvider in tests: the fake client's session, project screen,
 * actions that only record calls. Import it after `freshClient()` so it shares the module
 * graph (and the SessionCtx) of the components under test. */
import type { ReactNode } from 'react'
import { vi } from 'vitest'
import { SessionCtx, type SessionApi } from '../store/session'
import { currentFakeClient } from './fakeClient'

export function testSessionApi(): SessionApi | null {
  const client = currentFakeClient()
  const session = client.sessionValue
  if (!session) return null
  return {
    session,
    screen: { kind: 'project', id: session.workspaces[0]?.id ?? '' },
    notice: null,
    openProject: vi.fn(),
    goHome: vi.fn(),
    lost: vi.fn(),
    closeProject: vi.fn(),
    refresh: vi.fn(async () => client.sessionValue ?? session),
    clearNotice: vi.fn(),
    signOut: vi.fn(async () => {}),
  }
}

export function TestSession({ api, children }: { api?: SessionApi | null; children: ReactNode }) {
  const value = api === undefined ? testSessionApi() : api
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>
}

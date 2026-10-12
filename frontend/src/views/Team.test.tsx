import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import { agent, user } from '../test/builders'
import { page } from '../test/pages'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const team = () =>
  page('team', async () => {
    const { Team } = await import('./Team')
    return <Team />
  })

describe('Team', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('owners see no invite form (it lives in Settings) and no create-agent form', async () => {
    await bootWorkspace({}, team, { role: 'owner' })
    expect(screen.queryByRole('button', { name: 'Create invitation' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Create agent' })).toBeNull()
    expect(screen.queryByLabelText('Agent name')).toBeNull()
  })

  it('agents show no pause, stop or resume controls', async () => {
    await bootWorkspace({ agents: [agent('agent-1')] }, team, { role: 'owner', memberId: 'agent-1' })
    expect(screen.queryByRole('button', { name: /pause|stop|resume/i })).toBeNull()
    expect(screen.getByText('Agent runs arrive in phase 6.')).toBeTruthy()
  })

  it('the people list shows what a working teammate works on, not their role', async () => {
    const prepared = await freshClient()
    const orgList = vi.spyOn(prepared, 'listMembers')
    prepared.members = [
      { user: user('user-1', 'Fran'), role: 'owner' },
      { user: user('user-2', 'Ana'), role: 'member' },
    ]
    const { client } = await bootWorkspace({ users: [user('user-1', 'Fran'), user('user-2', 'Ana')] }, team, { role: 'owner', client: prepared })
    const anaRow = await screen.findByRole('button', { name: /Ana/ })
    await waitFor(() => expect(anaRow.textContent).toContain('member')) // project roles loaded
    expect(orgList).not.toHaveBeenCalled()
    act(() =>
      client.handlers?.onPresence([
        { workspaceId: 'ws-1', actorId: 'user-2', actorKind: 'user', state: 'working', activity: 'Working on #12 with Claude Code', currentTaskId: null, updatedAt: '2026-10-01T00:00:00Z' },
      ]),
    )
    await waitFor(() => expect(screen.getByRole('button', { name: /Ana/ }).textContent).toContain('Working on #12 with Claude Code'))
  })
})

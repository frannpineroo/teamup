import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import { agent, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function team() {
  const { Team } = await import('./Team')
  return <Team />
}

describe('Team', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('owners see the invite form and no create-agent form', async () => {
    await bootWorkspace({}, team, { role: 'owner' })
    expect(screen.getByRole('button', { name: 'Create invitation' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Create agent' })).toBeNull()
    expect(screen.queryByLabelText('Agent name')).toBeNull()
  })

  it('members do not see the invite form', async () => {
    await bootWorkspace({}, team, { role: 'member' })
    expect(screen.queryByRole('button', { name: 'Create invitation' })).toBeNull()
  })

  it('creating an invitation shows the token once', async () => {
    const { client } = await bootWorkspace({}, team, { role: 'owner' })
    const invite = vi.spyOn(client, 'createInvitation')
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }))
    await waitFor(() => expect(invite).toHaveBeenCalledWith('ws-1', 'a@example.test', 'member'))
    expect(await screen.findByText('token-a@example.test')).toBeTruthy()
    expect(screen.getByText('Share this token; it is shown only once.')).toBeTruthy()
  })

  it('agents show no pause, stop or resume controls', async () => {
    await bootWorkspace({ agents: [agent('agent-1')] }, team, { role: 'owner', memberId: 'agent-1' })
    expect(screen.queryByRole('button', { name: /pause|stop|resume/i })).toBeNull()
    expect(screen.getByText('Agent runs arrive in phase 6.')).toBeTruthy()
  })

  it('the people list shows what a working teammate works on, not their role', async () => {
    const prepared = await freshClient()
    vi.spyOn(prepared, 'listMembers').mockResolvedValue([
      { user: user('user-1', 'Fran'), role: 'owner' },
      { user: user('user-2', 'Ana'), role: 'member' },
    ])
    const { client } = await bootWorkspace({ users: [user('user-1', 'Fran'), user('user-2', 'Ana')] }, team, { role: 'owner', client: prepared })
    const anaRow = await screen.findByRole('button', { name: /Ana/ })
    await waitFor(() => expect(anaRow.textContent).toContain('member')) // roles loaded
    act(() =>
      client.handlers?.onPresence([
        { workspaceId: 'ws-1', actorId: 'user-2', actorKind: 'user', state: 'working', activity: 'Working on #12 with Claude Code', currentTaskId: null, updatedAt: '2026-10-01T00:00:00Z' },
      ]),
    )
    await waitFor(() => expect(screen.getByRole('button', { name: /Ana/ }).textContent).toContain('Working on #12 with Claude Code'))
  })
})

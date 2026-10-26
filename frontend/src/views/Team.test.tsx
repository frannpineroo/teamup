import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import { agent, task, thread, user } from '../test/builders'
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

  it('an admin invites people from the + next to People', async () => {
    const { client } = await bootWorkspace({}, team, { role: 'admin' })
    fireEvent.click(await screen.findByRole('button', { name: 'Invite people' }))
    const dialog = screen.getByRole('dialog', { name: 'Invite people' })
    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'bob@example.com' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }))
    expect(await within(dialog).findByText('Invitation sent to bob@example.com.')).toBeTruthy()
    expect(client.createInvitation).toHaveBeenCalledWith('ws-1', 'bob@example.com', 'member')
  })

  it('a member has no invite button', async () => {
    await bootWorkspace({}, team, { role: 'member' })
    await screen.findByRole('navigation', { name: 'Conversations' })
    expect(screen.queryByRole('button', { name: 'Invite people' })).toBeNull()
  })

  it('an agent shows only the header: no controls, no note, no chat', async () => {
    await bootWorkspace({ agents: [agent('agent-1')] }, team, { role: 'owner', memberId: 'agent-1' })
    expect(screen.queryByRole('button', { name: /pause|stop|resume/i })).toBeNull()
    expect(screen.queryByText('Agent runs arrive in phase 6.')).toBeNull()
    expect(screen.queryByRole('textbox', { name: /Message/ })).toBeNull()
  })

  it('a person shows a one-line header with what they work on, linked to the task', async () => {
    const booted = await bootWorkspace(
      { users: [user('user-1', 'Fran'), user('user-2', 'Ana')], tasks: [task('task-12', { seq: 12, title: 'Login' })] },
      team,
      { memberId: 'user-2' },
    )
    act(() =>
      booted.client.handlers?.onPresence([
        { workspaceId: 'ws-1', actorId: 'user-2', actorKind: 'user', state: 'working', activity: 'Working on #12', currentTaskId: 'task-12', updatedAt: '2026-10-01T00:00:00Z' },
      ]),
    )
    const head = await screen.findByRole('banner', { name: 'Ana' })
    expect(head.textContent).toContain('working')
    fireEvent.click(within(head).getByRole('button', { name: 'working on #12 Login' }))
    expect(booted.store.taskId).toBe('task-12')
    expect(screen.queryByText('Now')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open task' })).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Message Ana' })).toBeTruthy()
  })

  it('my own entry identifies me and explains the empty view', async () => {
    await bootWorkspace({ users: [user('user-1', 'Fran')] }, team, { memberId: 'user-1' })
    expect(screen.getByRole('banner', { name: 'Fran' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Fran \(you\)/ })).toBeTruthy()
    expect(screen.getByText('This is you.')).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: /Message/ })).toBeNull()
  })

  it('a channel shows "# title · N members"', async () => {
    const GENERAL = 'thread-general-ws-1'
    const general = { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const }
    const ctx = await bootWorkspace({ users: [user('user-1', 'Ana'), user('user-2', 'Beto')], threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    expect(screen.getByRole('banner', { name: 'General' }).textContent).toContain('# General · 2 members')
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

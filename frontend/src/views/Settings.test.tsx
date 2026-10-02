import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import { user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function bootSettings(role: 'owner' | 'admin' | 'member' = 'owner') {
  const client = await freshClient()
  client.members = [
    { user: user('user-1', 'Fran'), role },
    { user: user('user-2', 'Ana'), role: 'member' },
  ]
  client.invitations = [
    { id: 'inv-old', email: 'old@example.com', role: 'member', invitedBy: 'user-1', createdAt: '2026-09-01T00:00:00Z', expiresAt: '2026-09-08T00:00:00Z', expired: true },
  ]
  const booted = await bootWorkspace(
    {},
    async () => {
      const { Settings } = await import('./Settings')
      return <Settings />
    },
    { client, role },
  )
  return { ...booted, client }
}

describe('Settings', () => {
  it('lets an admin edit the project', async () => {
    const { client, sessionApi } = await bootSettings('owner')
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Shop ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(client.updateWorkspace).toHaveBeenCalledWith('ws-1', { name: 'Shop', repoUrl: null, defaultBranch: 'main' }))
    await waitFor(() => expect(sessionApi.refresh).toHaveBeenCalled())
    expect(await screen.findByText('Saved')).toBeTruthy()
  })

  it('shows the server error under the form', async () => {
    const { client } = await bootSettings('owner')
    client.updateWorkspace.mockRejectedValueOnce(new Error('defaultBranch must be 1 to 200 characters without spaces'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('defaultBranch must be 1 to 200 characters without spaces')).toBeTruthy()
  })

  it('is read-only for a member and hides invitations', async () => {
    await bootSettings('member')
    expect((screen.getByLabelText('Name') as HTMLInputElement).readOnly).toBe(true)
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Invitations' })).toBeNull()
  })

  it('lists members with their project role', async () => {
    await bootSettings('admin')
    const members = await screen.findByRole('list', { name: 'Members' })
    await waitFor(() => expect(within(members).getAllByRole('listitem')).toHaveLength(2))
    // Your own row is read-only and shows your role.
    const mine = within(members).getByText('Fran').closest('li')!
    expect(within(mine).getByText('admin')).toBeTruthy()
  })

  it('shows the linked folder', async () => {
    await bootSettings('owner')
    expect(await screen.findByText('/repo')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Change folder…' })).toBeTruthy()
  })

  it('invites, shows the token once, lists and revokes', async () => {
    const { client } = await bootSettings('owner')
    expect(await screen.findByText('Expired')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bob@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }))
    expect(await screen.findByText('token-bob@example.com')).toBeTruthy()
    expect(client.createInvitation).toHaveBeenCalledWith('ws-1', 'bob@example.com', 'member')
    const pending = screen.getByRole('list', { name: 'Pending invitations' })
    await waitFor(() => expect(within(pending).getByText('bob@example.com')).toBeTruthy())
    fireEvent.click(within(pending).getAllByRole('button', { name: 'Revoke' })[0])
    await waitFor(() => expect(within(pending).queryByText('bob@example.com')).toBeNull())
    expect(client.revokeInvitation).toHaveBeenCalledWith('ws-1', 'inv-bob@example.com')
  })

  it('only an owner can invite owners', async () => {
    await bootSettings('admin')
    const roles = within(screen.getByLabelText('Role')).getAllByRole('option').map((o) => o.textContent)
    expect(roles).not.toContain('owner')
  })

  it('never says workspace or organization', async () => {
    await bootSettings('owner')
    await screen.findByRole('list', { name: 'Members' })
    expect(screen.getByTestId('settings').textContent).not.toMatch(/workspace|organization/i)
  })
})

describe('Settings administration', () => {
  it('an admin changes a role and removes someone, but cannot touch owners', async () => {
    const { client } = await bootSettings('admin')
    const list = await screen.findByRole('list', { name: 'Members' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2))
    expect(within(list).queryByLabelText('Role of Fran')).toBeNull() // yourself
    const anaRole = within(list).getByLabelText('Role of Ana') as HTMLSelectElement
    expect([...anaRole.options].map((o) => o.value)).not.toContain('owner')
    fireEvent.change(anaRole, { target: { value: 'admin' } })
    await waitFor(() => expect(client.updateMember).toHaveBeenCalledWith('ws-1', 'user-2', 'admin'))
    fireEvent.click(within(list).getByRole('button', { name: 'Remove Ana' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Remove member' })).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(client.removeMember).toHaveBeenCalledWith('ws-1', 'user-2'))
  })

  it('an admin cannot change or remove an owner', async () => {
    const client = await freshClient()
    client.members = [
      { user: user('user-1', 'Fran'), role: 'admin' },
      { user: user('user-3', 'Olga'), role: 'owner' },
    ]
    await bootWorkspace({}, async () => {
      const { Settings } = await import('./Settings')
      return <Settings />
    }, { client, role: 'admin' })
    const list = await screen.findByRole('list', { name: 'Members' })
    await waitFor(() => expect(within(list).getByText('Olga')).toBeTruthy())
    expect(within(list).queryByLabelText('Role of Olga')).toBeNull()
    expect(within(list).queryByRole('button', { name: 'Remove Olga' })).toBeNull()
  })

  it('leaving goes home without the lost-access notice', async () => {
    const { client, sessionApi } = await bootSettings('member')
    fireEvent.click(screen.getByRole('button', { name: 'Leave project…' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Leave project' })).getByRole('button', { name: 'Leave' }))
    await waitFor(() => expect(client.removeMember).toHaveBeenCalledWith('ws-1', 'user-1'))
    await waitFor(() => expect(sessionApi.closeProject).toHaveBeenCalled())
    expect(sessionApi.refresh).toHaveBeenCalled()
  })

  it('the last owner leaving sees why it failed', async () => {
    const { client } = await bootSettings('owner')
    client.removeMember.mockRejectedValueOnce(Object.assign(new Error('transfer ownership first'), { code: 'conflict' }))
    fireEvent.click(screen.getByRole('button', { name: 'Leave project…' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Leave project' })).getByRole('button', { name: 'Leave' }))
    expect(await screen.findByText('Transfer ownership first')).toBeTruthy()
  })

  it('deleting needs the exact name and calls once', async () => {
    const { client, sessionApi } = await bootSettings('owner')
    fireEvent.click(screen.getByRole('button', { name: 'Delete project…' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete project' })
    const del = within(dialog).getByRole('button', { name: 'Delete' }) as HTMLButtonElement
    expect(del.disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('Type the project name'), { target: { value: 'Workspace' } })
    fireEvent.click(del)
    fireEvent.click(del)
    await waitFor(() => expect(sessionApi.closeProject).toHaveBeenCalled())
    expect(client.deleteWorkspace).toHaveBeenCalledTimes(1)
    expect(client.deleteWorkspace).toHaveBeenCalledWith('ws-1')
  })

  it('only owners see the danger zone', async () => {
    await bootSettings('admin')
    expect(screen.queryByRole('button', { name: 'Delete project…' })).toBeNull()
  })
})

describe('Settings follows resyncs', () => {
  it('reloads the member list when memberships change', async () => {
    const { client } = await bootSettings('owner')
    const list = await screen.findByRole('list', { name: 'Members' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2))
    client.members = [...client.members, { user: user('user-3', 'Olga'), role: 'member' }]
    act(() => client.handlers!.onResync())
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3))
  })
})

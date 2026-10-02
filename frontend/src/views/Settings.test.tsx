import { fireEvent, screen, waitFor, within } from '@testing-library/react'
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
    expect(within(members).getByText('admin')).toBeTruthy()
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

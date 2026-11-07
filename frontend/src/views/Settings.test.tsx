import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import { user } from '../test/builders'
import { page } from '../test/pages'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function bootSettings(role: 'owner' | 'admin' | 'member' = 'owner', section: string | null = 'General') {
  const client = await freshClient()
  client.members = [
    { user: user('user-1', 'Fran'), role },
    { user: user('user-2', 'Ana'), role: 'member' },
  ]
  client.invitations = [
    { id: 'inv-old', email: 'old@example.com', role: 'member', invitedBy: 'user-1', createdAt: '2026-09-01T00:00:00Z', expiresAt: '2026-09-08T00:00:00Z', expired: true, declined: false, declinedAt: null },
  ]
  const booted = await bootWorkspace(
    {},
    () => page('settings', async () => {
      const { Settings } = await import('./Settings')
      return <Settings />
    }),
    { client, role },
  )
  if (section) fireEvent.click(within(await screen.findByRole('navigation', { name: 'Settings sections' })).getByRole('button', { name: section }))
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
    await bootSettings('admin', 'Members')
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
    const { client } = await bootSettings('owner', 'Invitations')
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

  it('shows a declined invitation without Revoke', async () => {
    const booted = await bootSettings('owner', null)
    booted.client.invitations = [
      { id: 'inv-no', email: 'no@example.com', role: 'member', invitedBy: 'user-1', createdAt: '2026-10-01T00:00:00Z', expiresAt: '2030-01-01T00:00:00Z', expired: false, declined: true, declinedAt: '2026-10-02T00:00:00Z' },
    ]
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Settings sections' })).getByRole('button', { name: 'Invitations' }))
    const pending = await screen.findByRole('list', { name: 'Pending invitations' })
    const row = (await within(pending).findByText('no@example.com')).closest('li')!
    expect(within(row).getByText('Declined')).toBeTruthy()
    expect(within(row).queryByRole('button', { name: 'Revoke' })).toBeNull()
  })

  it('says whether the invitation email went out, keeping the token', async () => {
    const { client } = await bootSettings('owner', 'Invitations')
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bob@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }))
    expect(await screen.findByText('Invitation sent to bob@example.com.')).toBeTruthy()
    expect(screen.getByText('token-bob@example.com')).toBeTruthy()

    client.emailSentValue = false
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ann@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }))
    expect(await screen.findByText('Email not sent; share the token.')).toBeTruthy()
    expect(screen.getByText('token-ann@example.com')).toBeTruthy()
  })

  it('only an owner can invite owners', async () => {
    await bootSettings('admin', 'Invitations')
    const roles = within(screen.getByLabelText('Role')).getAllByRole('option').map((o) => o.textContent)
    expect(roles).not.toContain('owner')
  })

  it('never says workspace or organization', async () => {
    await bootSettings('owner', 'Members')
    await screen.findByRole('list', { name: 'Members' })
    // The section nav (with the project's own name, literally "Workspace" in the fixture)
    // lives in the sidebar, outside this page.
    const copy = screen.getByTestId('settings').cloneNode(true) as HTMLElement
    expect(copy.querySelector('.settings-nav')).toBeNull()
    expect(copy.textContent).not.toMatch(/workspace|organization/i)
  })
})

describe('Settings administration', () => {
  it('an admin changes a role and removes someone, but cannot touch owners', async () => {
    const { client } = await bootSettings('admin', 'Members')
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
    await bootWorkspace({}, () => page('settings', async () => {
      const { Settings } = await import('./Settings')
      return <Settings />
    }), { client, role: 'admin' })
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Settings sections' })).getByRole('button', { name: 'Members' }))
    const list = await screen.findByRole('list', { name: 'Members' })
    await waitFor(() => expect(within(list).getByText('Olga')).toBeTruthy())
    expect(within(list).queryByLabelText('Role of Olga')).toBeNull()
    expect(within(list).queryByRole('button', { name: 'Remove Olga' })).toBeNull()
  })

  it('leaving goes home without the lost-access notice', async () => {
    const { client, sessionApi } = await bootSettings('member', 'Members')
    fireEvent.click(screen.getByRole('button', { name: 'Leave project…' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Leave project' })).getByRole('button', { name: 'Leave' }))
    await waitFor(() => expect(client.removeMember).toHaveBeenCalledWith('ws-1', 'user-1'))
    await waitFor(() => expect(sessionApi.closeProject).toHaveBeenCalled())
    expect(sessionApi.refresh).toHaveBeenCalled()
  })

  it('the last owner leaving sees why it failed', async () => {
    const { client } = await bootSettings('owner', 'Members')
    client.removeMember.mockRejectedValueOnce(Object.assign(new Error('transfer ownership first'), { code: 'conflict' }))
    fireEvent.click(screen.getByRole('button', { name: 'Leave project…' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Leave project' })).getByRole('button', { name: 'Leave' }))
    expect(await screen.findByText('Transfer ownership first')).toBeTruthy()
  })

  it('deleting needs the exact name and calls once', async () => {
    const { client, sessionApi } = await bootSettings('owner', 'Danger zone')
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
    const { client } = await bootSettings('owner', 'Members')
    const list = await screen.findByRole('list', { name: 'Members' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2))
    client.members = [...client.members, { user: user('user-3', 'Olga'), role: 'member' }]
    act(() => client.handlers!.onResync())
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3))
  })
})

describe('Settings (R1)', () => {
  it('opens in Account with the app and project sections', async () => {
    await bootSettings('owner', null)
    const nav = await screen.findByRole('navigation', { name: 'Settings sections' })
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual(['Account', 'Appearance', 'Editor', 'General', 'Labels', 'Members', 'Invitations', 'Danger zone'])
    expect(within(nav).getByRole('button', { name: 'Account' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('heading', { name: 'Account' })).toBeTruthy()
  })

  it('hides Invitations and Danger zone from a member', async () => {
    await bootSettings('member', null)
    const nav = await screen.findByRole('navigation', { name: 'Settings sections' })
    expect(within(nav).queryByRole('button', { name: 'Invitations' })).toBeNull()
    expect(within(nav).queryByRole('button', { name: 'Danger zone' })).toBeNull()
  })

  it('shows the account and logs out', async () => {
    const { sessionApi } = await bootSettings('owner', 'Account')
    expect(screen.getByText(sessionApi.session.user.email)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(sessionApi.signOut).toHaveBeenCalled())
  })

  it('asks before logging out with running terminals', async () => {
    const { sessionApi } = await bootSettings('owner', 'Account')
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab(''))
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(await screen.findByText('Running terminals will be closed')).toBeTruthy()
    expect(sessionApi.signOut).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(sessionApi.signOut).toHaveBeenCalled())
  })

  it('shows the error when logging out fails', async () => {
    const { sessionApi } = await bootSettings('owner', 'Account')
    ;(sessionApi.signOut as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('keychain locked'))
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(await screen.findByText('keychain locked')).toBeTruthy()
  })
})


describe('Appearance', () => {
  it('saves and applies the selected theme', async () => {
    localStorage.removeItem('teamup.theme')
    await bootSettings('owner', 'Appearance')
    expect((screen.getByRole('radio', { name: 'System' }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('teamup.theme')).toBe('light')
    localStorage.removeItem('teamup.theme')
    delete document.documentElement.dataset.theme
  })
})


describe('Editor', () => {
  it('the Editor section saves the choice and disables a missing editor', async () => {
    localStorage.removeItem('teamup.editor')
    try {
      const { client } = await bootSettings('owner', null)
      client.editors = { list: vi.fn(async () => [
        { id: 'vscode' as const, name: 'Visual Studio Code', installed: true },
        { id: 'cursor' as const, name: 'Cursor', installed: true },
      ]), open: vi.fn(async () => {}) }
      const nav = screen.getByRole('navigation', { name: 'Settings sections' })
      fireEvent.click(within(nav).getByRole('button', { name: 'Editor' }))
      expect((await screen.findByRole('radio', { name: 'Visual Studio Code' }) as HTMLInputElement).checked).toBe(true)
      fireEvent.click(screen.getByRole('radio', { name: 'Cursor' }))
      expect(localStorage.getItem('teamup.editor')).toBe('cursor')
      fireEvent.click(within(nav).getByRole('button', { name: 'Account' }))
      client.editors.list.mockResolvedValueOnce([
        { id: 'vscode', name: 'Visual Studio Code', installed: false },
        { id: 'cursor', name: 'Cursor', installed: true },
      ])
      fireEvent.click(within(nav).getByRole('button', { name: 'Editor' }))
      const missing = await screen.findByRole('radio', { name: 'Visual Studio Code Not installed' }) as HTMLInputElement
      expect(missing.disabled).toBe(true)
      expect((screen.getByRole('radio', { name: 'Cursor' }) as HTMLInputElement).checked).toBe(true)
    } finally {
      localStorage.removeItem('teamup.editor')
    }
  })

  it('saves another installed editor and restores it when the section reopens', async () => {
    localStorage.removeItem('teamup.editor')
    try {
      const { client } = await bootSettings('owner', null)
      client.editors = { list: vi.fn(async () => [
        { id: 'vscode' as const, name: 'Visual Studio Code', installed: true },
        { id: 'cursor' as const, name: 'Cursor', installed: true },
      ]), open: vi.fn(async () => {}) }
      const nav = screen.getByRole('navigation', { name: 'Settings sections' })
      fireEvent.click(within(nav).getByRole('button', { name: 'Editor' }))
      fireEvent.click(await screen.findByRole('radio', { name: 'Cursor' }))
      expect(localStorage.getItem('teamup.editor')).toBe('cursor')
      fireEvent.click(within(nav).getByRole('button', { name: 'Account' }))
      fireEvent.click(within(nav).getByRole('button', { name: 'Editor' }))
      expect((await screen.findByRole('radio', { name: 'Cursor' }) as HTMLInputElement).checked).toBe(true)
    } finally {
      localStorage.removeItem('teamup.editor')
    }
  })
})

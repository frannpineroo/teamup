import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MyInvitation } from '../../client/types'
import type { SessionApi } from '../../store/session'
import { session } from '../../test/builders'
import { installFakeClient, type FakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

let client: FakeClient

function invitation(id: string, project: string, createdAt: string): MyInvitation {
  return {
    id,
    workspace: { id: `ws-${id}`, name: project },
    role: 'member',
    invitedBy: { id: 'user-2', name: 'Ana' },
    createdAt,
    expiresAt: '2030-01-01T00:00:00Z',
  }
}

async function renderInvitations() {
  const { SessionCtx } = await import('../../store/session')
  const { PendingInvitations } = await import('./PendingInvitations')
  const api = {
    session: client.sessionValue!,
    openProject: vi.fn(),
    refresh: vi.fn(async () => client.sessionValue!),
  } as unknown as SessionApi
  const { container } = render(
    <SessionCtx.Provider value={api}>
      <PendingInvitations />
    </SessionCtx.Provider>,
  )
  return { api, container }
}

describe('PendingInvitations', () => {
  beforeEach(() => {
    client = installFakeClient()
    client.sessionValue = session()
  })

  it('renders nothing without invitations', async () => {
    const { container } = await renderInvitations()
    await waitFor(() => expect(container.textContent).toBe(''))
    expect(screen.queryByRole('region', { name: 'Invitations' })).toBeNull()
  })

  it('lists each invitation with who sent it and the role', async () => {
    client.myInvitations = [invitation('a', 'Shop', '2026-10-02T00:00:00Z'), invitation('b', 'Docs', '2026-10-01T00:00:00Z')]
    await renderInvitations()
    expect(await screen.findByRole('region', { name: 'Invitations' })).toBeTruthy()
    expect(screen.getByText('Shop')).toBeTruthy()
    expect(screen.getByText('Docs')).toBeTruthy()
    expect(screen.getAllByText('from Ana · member')).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Accept' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Decline' })).toHaveLength(2)
    expect(document.querySelector('.button.primary')).toBeNull()
  })

  it('accepts and opens the project', async () => {
    client.myInvitations = [invitation('a', 'Shop', '2026-10-02T00:00:00Z')]
    const { api } = await renderInvitations()
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(api.openProject).toHaveBeenCalledWith('ws-a'))
    expect(client.acceptInvitationById).toHaveBeenCalledWith('a')
    expect(api.refresh).toHaveBeenCalled()
  })

  it('declines and drops the row', async () => {
    client.myInvitations = [invitation('a', 'Shop', '2026-10-02T00:00:00Z'), invitation('b', 'Docs', '2026-10-01T00:00:00Z')]
    await renderInvitations()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Decline' }))[0])
    await waitFor(() => expect(screen.queryByText('Shop')).toBeNull())
    expect(client.declineInvitation).toHaveBeenCalledWith('a')
    expect(screen.getByText('Docs')).toBeTruthy()
  })

  it('shows a failure and disables the buttons while a call runs', async () => {
    client.myInvitations = [invitation('a', 'Shop', '2026-10-02T00:00:00Z')]
    await renderInvitations()
    let fail: (err: Error) => void = () => {}
    client.declineInvitation.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
    fireEvent.click(await screen.findByRole('button', { name: 'Decline' }))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Accept' }) as HTMLButtonElement).disabled).toBe(true))
    expect((screen.getByRole('button', { name: 'Decline' }) as HTMLButtonElement).disabled).toBe(true)
    fail(new Error('invitation not found'))
    expect((await screen.findByRole('alert')).textContent).toBe('invitation not found')
    expect(document.querySelector('.form-error')).toBeTruthy()
  })
})

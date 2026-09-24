import { act, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { at, serverOp, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function activity() {
  const { Activity } = await import('./Activity')
  return <Activity />
}

async function overview() {
  const { Overview } = await import('./Overview')
  return <Overview />
}

describe('Overview and Activity with real data', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('Activity shows an empty state with no events', async () => {
    await bootWorkspace({}, activity)
    expect(screen.getByText('No activity yet.')).toBeTruthy()
  })

  it('Activity shows events derived from live ops', async () => {
    const { client } = await bootWorkspace({}, activity)
    await act(() => client.echo([serverOp('task.create', 'task-1', { title: 'Ship' }, 1)]))
    expect(screen.getByText(/created “Ship”/)).toBeTruthy()
    expect(screen.queryByText('No activity yet.')).toBeNull()
  })

  it('Overview shows the workspace name and empty states, and no invented presence', async () => {
    await bootWorkspace({ users: [user('user-1'), user('user-2', 'Ana')] }, overview)
    expect(screen.getByRole('heading', { name: 'Workspace' })).toBeTruthy()
    expect(screen.getByText('Nobody online.')).toBeTruthy()
    expect(screen.getByText('No tasks in motion.')).toBeTruthy()
    expect(screen.getByText('No activity yet.')).toBeTruthy()
    expect(screen.queryByText('Ana')).toBeNull()
    expect(screen.queryByText(/working/i)).toBeNull()
  })

  it('Overview lists only people whose presence says they are online', async () => {
    const { client } = await bootWorkspace({ users: [user('user-1'), user('user-2', 'Ana'), user('user-3', 'Bea')] }, overview)
    await act(async () => {
      client.handlers!.onPresence([
        { workspaceId: 'ws-1', actorId: 'user-2', actorKind: 'user', state: 'active', activity: 'Reviewing', updatedAt: at },
      ])
    })
    const online = screen.getByRole('heading', { name: 'Online now' }).closest('section')!
    expect(within(online).getByText('Ana')).toBeTruthy()
    expect(within(online).getByText('Reviewing')).toBeTruthy()
    expect(within(online).queryByText('Bea')).toBeNull()
  })

  it('a presence frame without a teammate takes them offline', async () => {
    const { client } = await bootWorkspace({ users: [user('user-1'), user('user-2', 'Ana')] }, overview)
    await act(async () => {
      client.handlers!.onPresence([
        { workspaceId: 'ws-1', actorId: 'user-2', actorKind: 'user', state: 'active', activity: 'Reviewing', updatedAt: at },
      ])
    })
    expect(screen.queryByText('Nobody online.')).toBeNull()
    // The server sends the whole swept list each frame; Ana's entry expired.
    await act(async () => {
      client.handlers!.onPresence([])
    })
    expect(screen.getByText('Nobody online.')).toBeTruthy()
  })
})

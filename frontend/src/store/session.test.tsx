import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { session } from '../test/builders'
import { installFakeClient, type FakeClient } from '../test/fakeClient'
import type { SessionApi } from './session'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

let client: FakeClient

async function mount() {
  const { SessionProvider, useSession } = await import('./session')
  const { terminal, resetTerminalStore } = await import('./terminal')
  resetTerminalStore()
  let api: SessionApi | null = null
  function Probe() {
    api = useSession()
    return <span data-testid="screen">{api.screen.kind === 'home' ? 'home' : api.screen.id}</span>
  }
  render(
    <SessionProvider>
      <Probe />
    </SessionProvider>,
  )
  await waitFor(() => expect(api).not.toBeNull())
  return {
    get api() {
      return api!
    },
    terminal,
  }
}

describe('SessionProvider', () => {
  beforeEach(() => {
    client = installFakeClient()
    client.sessionValue = session()
  })

  it('starts on Home even with projects', async () => {
    await mount()
    expect(screen.getByTestId('screen').textContent).toBe('home')
  })

  it('opens a project and goes home', async () => {
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    expect(screen.getByTestId('screen').textContent).toBe('ws-1')
    act(() => s.api.goHome())
    await waitFor(() => expect(screen.getByTestId('screen').textContent).toBe('home'))
    expect(client.projects.close).toHaveBeenCalled()
  })

  it('asks before closing live terminals and keeps them on cancel', async () => {
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    await act(() => s.terminal.openTab('shell'))
    act(() => s.api.goHome())
    expect(screen.getByRole('dialog', { name: 'Close terminals' })).toBeTruthy()
    expect(screen.getByText('1 terminal is open and will be closed.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByTestId('screen').textContent).toBe('ws-1')
    expect(s.terminal.getState().tabs).toHaveLength(1)

    act(() => s.api.goHome())
    fireEvent.click(screen.getByRole('button', { name: 'Close terminals' }))
    await waitFor(() => expect(screen.getByTestId('screen').textContent).toBe('home'))
    expect(s.terminal.getState().tabs).toHaveLength(0)
  })

  it('lost() goes home with a notice and rereads the session', async () => {
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    client.sessionValue = { ...session(), workspaces: [] }
    await act(async () => s.api.lost('ws-1'))
    expect(screen.getByTestId('screen').textContent).toBe('home')
    expect(s.api.notice).toBe('You no longer have access to Workspace')
    await waitFor(() => expect(s.api.session.workspaces).toHaveLength(0))
  })
})

describe('closing a project that is gone', () => {
  beforeEach(() => {
    client = installFakeClient()
    client.sessionValue = session()
  })

  it('closeProject goes home without asking, even with live terminals', async () => {
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    await act(() => s.terminal.openTab('shell'))
    act(() => s.api.closeProject())
    expect(screen.queryByRole('dialog', { name: 'Close terminals' })).toBeNull()
    expect(screen.getByTestId('screen').textContent).toBe('home')
    expect(s.api.notice).toBeNull()
    expect(s.terminal.getState().tabs).toHaveLength(0)
  })

  it('signOut closes terminals, signs out and shows the sign-in screen', async () => {
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    await act(() => s.terminal.openTab(''))
    await act(() => s.api.signOut())
    expect(client.signOut).toHaveBeenCalled()
    expect(s.terminal.getState().tabs).toHaveLength(0)
    expect(screen.getByText('Signed out')).toBeTruthy()
    expect(screen.queryByTestId('screen')).toBeNull()
    client.sessionValue = session()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(screen.getByTestId('screen').textContent).toBe('home'))
  })

  it('signOut keeps the session when it fails', async () => {
    const s = await mount()
    client.signOut.mockRejectedValueOnce(new Error('keychain locked'))
    await expect(s.api.signOut()).rejects.toThrow('keychain locked')
    expect(screen.getByTestId('screen')).toBeTruthy()
  })
})

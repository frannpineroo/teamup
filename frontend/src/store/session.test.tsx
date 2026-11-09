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
    if (api.screen.kind === 'project') expect(terminal.getState().project).toBe(api.screen.id)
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

  it('opening a project sets the terminal project before it renders', async () => {
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    expect(screen.getByTestId('screen').textContent).toBe('ws-1')
    act(() => s.api.goHome())
    await waitFor(() => expect(screen.getByTestId('screen').textContent).toBe('home'))
    expect(client.projects.close).not.toHaveBeenCalled()
  })

  it('switching project and going Home keep every terminal without asking', async () => {
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    await act(() => s.terminal.openTab('claude'))
    act(() => s.api.openProject('P2'))
    act(() => s.api.goHome())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(s.terminal.getState().tabs).toHaveLength(1)
    act(() => s.api.openProject('ws-1'))
    expect(s.terminal.getState().activeId).toBe('term-1')
    expect(client.terminal.close).not.toHaveBeenCalled()
    expect(client.projects.close).not.toHaveBeenCalled()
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
    act(() => { void s.api.signOut() })
    fireEvent.click(screen.getByRole('button', { name: 'Close terminals' }))
    await waitFor(() => expect(client.signOut).toHaveBeenCalled())
    expect(client.signOut).toHaveBeenCalled()
    expect(s.terminal.getState().tabs).toHaveLength(0)
    expect(screen.getByText('Sign in to teamup')).toBeTruthy()
    expect(screen.queryByText('Your session expired. Sign in again.')).toBeNull()
    expect((screen.getByRole('textbox', { name: 'Email' }) as HTMLInputElement).value).toBe('')
    expect(screen.queryByTestId('screen')).toBeNull()
    client.sessionValue = session()
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with GitHub' }))
    await waitFor(() => expect(screen.getByTestId('screen').textContent).toBe('home'))
  })

  it('signOut keeps the session when it fails', async () => {
    const s = await mount()
    client.signOut.mockRejectedValueOnce(new Error('keychain locked'))
    await expect(s.api.signOut()).rejects.toThrow('keychain locked')
    expect(screen.getByTestId('screen')).toBeTruthy()
  })
})

describe('signed out', () => {
  beforeEach(() => {
    client = installFakeClient()
  })

  async function mountSignedOut() {
    const { SessionProvider } = await import('./session')
    render(
      <SessionProvider>
        <span data-testid="screen">app</span>
      </SessionProvider>,
    )
  }

  it('shows the sign-in screen without opening the browser when there is no session', async () => {
    client.sessionValue = null
    await mountSignedOut()
    expect(await screen.findByText('Sign in to teamup')).toBeTruthy()
    expect(screen.queryByText('Your session expired. Sign in again.')).toBeNull()
    expect(client.signIn).not.toHaveBeenCalled()
  })

  it('shows the expired line on boot when the session was rejected', async () => {
    client.sessionValue = null
    client.reasonValue = { reason: 'expired', email: 'user@example.com' }
    await mountSignedOut()
    expect(await screen.findByText('Your session expired. Sign in again.')).toBeTruthy()
    expect((screen.getByRole('textbox', { name: 'Email' }) as HTMLInputElement).value).toBe('user@example.com')
  })

  it('auth:expired closes terminals and shows the expired line', async () => {
    client.sessionValue = session()
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    await act(() => s.terminal.openTab('shell'))
    act(() => client.emitAuthExpired())
    expect(await screen.findByText('Your session expired. Sign in again.')).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Close terminals' })).toBeNull()
    expect(s.terminal.getState().tabs).toHaveLength(0)
    expect((screen.getByRole('textbox', { name: 'Email' }) as HTMLInputElement).value).toBe(session().user.email)
  })

  it('a second auth:expired keeps the expired line and what was typed', async () => {
    client.sessionValue = session()
    const s = await mount()
    act(() => s.api.openProject('ws-1'))
    act(() => client.emitAuthExpired())
    const field = (await screen.findByRole('textbox', { name: 'Email' })) as HTMLInputElement
    fireEvent.change(field, { target: { value: 'typed@example.com' } })
    act(() => client.emitAuthExpired())
    expect(screen.getByText('Your session expired. Sign in again.')).toBeTruthy()
    expect((screen.getByRole('textbox', { name: 'Email' }) as HTMLInputElement).value).toBe('typed@example.com')
  })
})

it('sign out asks for terminals in other projects and Cancel keeps them', async () => {
  client = installFakeClient(); client.sessionValue = session()
  const s = await mount()
  act(() => s.api.openProject('P1'))
  await act(() => s.terminal.openTab('claude'))
  await act(() => s.terminal.openTab('claude'))
  act(() => s.api.goHome())
  act(() => { void s.api.signOut() })
  expect(screen.getByText('2 terminals are open and will be closed.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(client.signOut).not.toHaveBeenCalled()
  expect(client.terminal.close).not.toHaveBeenCalled()
})
it('lost closes only that project while another project has terminals', async () => {
  client = installFakeClient(); client.sessionValue = session()
  const s = await mount()
  act(() => s.api.openProject('P1'))
  await act(() => s.terminal.openTab('claude'))
  await act(async () => s.api.lost('P2'))
  expect(client.projects.close).toHaveBeenCalledWith('P2')
  expect(client.terminal.close).not.toHaveBeenCalled()
})

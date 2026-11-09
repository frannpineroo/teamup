import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { session } from '../test/builders'
import { installFakeClient, type FakeClient } from '../test/fakeClient'
import type { SessionApi } from '../store/session'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())
// xterm needs a real canvas; Home only cares that a tab opens.
vi.mock('../shared/components/TerminalView', () => ({ TerminalView: () => null }))

let client: FakeClient

async function renderHome(overrides: Partial<SessionApi> = {}) {
  const { SessionCtx } = await import('../store/session')
  const { Home } = await import('./Home')
  const api: SessionApi = {
    session: client.sessionValue!,
    screen: { kind: 'home' },
    notice: null,
    openProject: vi.fn(),
    goHome: vi.fn(),
    lost: vi.fn(),
    closeProject: vi.fn(),
    refresh: vi.fn(async () => client.sessionValue!),
    clearNotice: vi.fn(),
    signOut: vi.fn(async () => {}),
    ...overrides,
  }
  render(
    <SessionCtx.Provider value={api}>
      <Home />
    </SessionCtx.Provider>,
  )
  return api
}

const ws = (id: string, name: string, repoUrl: string | null = null) =>
  ({ id, orgId: 'org-1', name, repoUrl, defaultBranch: 'main', role: 'owner' as const })

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('Home', () => {
  beforeEach(async () => {
    client = installFakeClient()
    ;(await import('../store/terminal')).resetTerminalStore()
    client.sessionValue = { ...session(), workspaces: [ws('ws-a', 'Alpha'), ws('ws-b', 'Beta'), ws('ws-c', 'Gamma')] }
  })

  it('lists recent projects first, then the rest by name', async () => {
    client.projects.recent.mockResolvedValue([
      { workspaceId: 'ws-c', localPath: '/u/c', displayPath: '~/c', lastOpenedAt: '2026-10-01T10:00:00Z', missing: false },
      { workspaceId: 'ws-b', localPath: '/u/b', displayPath: '~/b', lastOpenedAt: '2026-09-01T10:00:00Z', missing: true },
    ])
    await renderHome()
    const list = await screen.findByRole('list', { name: 'Recent' })
    await waitFor(() =>
      expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual([
        expect.stringContaining('Gamma'),
        expect.stringContaining('Beta'),
        expect.stringContaining('Alpha'),
      ]),
    )
    expect(within(list).getByText('~/c')).toBeTruthy()
    expect(within(list).getByText('Folder not found')).toBeTruthy()
    expect(within(list).getByText('Not on this computer')).toBeTruthy()
  })

  it('opens a project from Recent', async () => {
    const api = await renderHome()
    fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
    expect(api.openProject).toHaveBeenCalledWith('ws-a')
  })

  it('Open folder with one match links and opens it', async () => {
    client.git.pickFolder.mockResolvedValue('/code/app')
    client.projects.inspectFolder.mockResolvedValue({ root: '/code/app', remoteUrl: 'git@x:a/b.git', matches: ['ws-b'] })
    const api = await renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }))
    await waitFor(() => expect(api.openProject).toHaveBeenCalledWith('ws-b'))
    expect(client.projects.link).toHaveBeenCalledWith('ws-b', '/code/app')
  })

  it('Open folder with several matches asks which project', async () => {
    client.git.pickFolder.mockResolvedValue('/code/app')
    client.projects.inspectFolder.mockResolvedValue({ root: '/code/app', remoteUrl: 'u', matches: ['ws-a', 'ws-c'] })
    const api = await renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a project' })
    fireEvent.click(within(dialog).getByRole('button', { name: /Gamma/ }))
    await waitFor(() => expect(api.openProject).toHaveBeenCalledWith('ws-c'))
    expect(client.projects.link).toHaveBeenCalledWith('ws-c', '/code/app')
  })

  it('Open folder without a match proposes a new project with the folder data', async () => {
    client.git.pickFolder.mockResolvedValue('/code/shop')
    client.projects.inspectFolder.mockResolvedValue({ root: '/code/shop', remoteUrl: 'https://github.com/a/shop', matches: [] })
    const api = await renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    expect((within(dialog).getByLabelText('Name') as HTMLInputElement).value).toBe('shop')
    expect((within(dialog).getByLabelText('Git URL') as HTMLInputElement).value).toBe('https://github.com/a/shop')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(api.openProject).toHaveBeenCalledWith('ws-new-1'))
    expect(client.projects.link).toHaveBeenCalledWith('ws-new-1', '/code/shop')
    expect(api.refresh).toHaveBeenCalled()
  })

  it('Clone from Git URL routes the clone like a folder', async () => {
    client.git.pickFolder.mockResolvedValue('/code')
    client.projects.cloneTo.mockResolvedValue({ root: '/code/app', remoteUrl: 'u', matches: ['ws-a'] })
    const api = await renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'Clone from Git URL…' }))
    type('Git URL', 'git@github.com:a/app.git')
    fireEvent.click(screen.getByRole('button', { name: 'Clone' }))
    await waitFor(() => expect(api.openProject).toHaveBeenCalledWith('ws-a'))
    expect(client.projects.cloneTo).toHaveBeenCalledWith('git@github.com:a/app.git', '/code')
  })

  it('shows a git error under the action', async () => {
    client.git.pickFolder.mockResolvedValue('/tmp/x')
    client.projects.inspectFolder.mockRejectedValue(Object.assign(new Error('nope'), { code: 'not_a_repo' }))
    await renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }))
    expect(await screen.findByText('That folder is not a git repository.')).toBeTruthy()
  })

  it('Join opens the project of the invitation', async () => {
    client.acceptResult = ws('ws-b', 'Beta')
    const api = await renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'Join with invitation…' }))
    type('Invitation token', ' tok ')
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(api.openProject).toHaveBeenCalledWith('ws-b'))
    expect(client.acceptInvitation).toHaveBeenCalledWith('tok')
    expect(api.refresh).toHaveBeenCalled()
  })

  it('Join shows the server error', async () => {
    client.acceptInvitation.mockRejectedValue(new Error('invitation has expired'))
    await renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'Join with invitation…' }))
    type('Invitation token', 'tok')
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    expect(await screen.findByText('invitation has expired')).toBeTruthy()
  })

  it('a double click on Create makes one project', async () => {
    let release: () => void = () => {}
    const spy = vi.spyOn(client, 'createWorkspace').mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(ws('ws-x', 'X'))
        }),
    )
    await renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'New project…' }))
    type('Name', 'X')
    const create = screen.getByRole('button', { name: 'Create' })
    fireEvent.click(create)
    fireEvent.click(create)
    await act(async () => release())
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('a double click on Open folder picks once', async () => {
    let release: (v: string) => void = () => {}
    client.git.pickFolder.mockImplementation(() => new Promise<string>((resolve) => (release = resolve)))
    await renderHome()
    const open = screen.getByRole('button', { name: 'Open folder…' })
    fireEvent.click(open)
    fireEvent.click(open)
    await act(async () => release(''))
    expect(client.git.pickFolder).toHaveBeenCalledTimes(1)
  })

  it('New shell starts a plain shell', async () => {
    await renderHome()
    fireEvent.click(await screen.findByRole('button', { name: 'New shell' }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenCalledWith('', '', 80, 24, undefined))
  })

  it('shows a terminal full screen with tabs, and Start again when the last one closes', async () => {
    const { terminal } = await import('../store/terminal')
    await renderHome()
    fireEvent.click(await screen.findByRole('button', { name: 'New shell' }))
    expect(await screen.findByRole('tab', { name: /Shell/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Home/ })).toBeNull()
    act(() => terminal.exited(terminal.getState().tabs[0].id))
    expect(await screen.findByRole('button', { name: 'New shell' })).toBeTruthy()
  })

  it('⌘W with Start in front does nothing; ⌘E does nothing on Home', async () => {
    const { terminal } = await import('../store/terminal')
    await renderHome()
    await act(() => terminal.openTab(''))
    fireEvent.click(screen.getByRole('tab', { name: 'Start' }))
    fireEvent.keyDown(window, { metaKey: true, code: 'KeyW' })
    fireEvent.keyDown(window, { metaKey: true, code: 'KeyE' })
    expect(terminal.getState().tabs).toHaveLength(1)
    expect(screen.getByRole('tab', { name: 'Start' }).getAttribute('aria-selected')).toBe('true')
  })

  it('Ctrl+` switches between Start and the open terminals without closing them', async () => {
    const { terminal } = await import('../store/terminal')
    await renderHome()
    await act(() => terminal.openTab(''))
    expect(screen.getByRole('tab', { name: /Shell/ })).toBeTruthy()
    act(() => void fireEvent.keyDown(window, { key: '`', ctrlKey: true }))
    expect(await screen.findByRole('button', { name: 'New shell' })).toBeTruthy()
    expect(terminal.getState().tabs).toHaveLength(1)
    act(() => void fireEvent.keyDown(window, { key: '`', ctrlKey: true }))
    expect(screen.queryByRole('button', { name: 'New shell' })).toBeNull()
    expect(screen.getByRole('tab', { name: /Shell/ })).toBeTruthy()
  })

  it('shows the notice once', async () => {
    const api = await renderHome({ notice: 'You no longer have access to Beta' })
    expect(screen.getByRole('status').textContent).toContain('You no longer have access to Beta')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(api.clearNotice).toHaveBeenCalled()
  })

  it('says when there are no projects', async () => {
    client.sessionValue = { ...session(), workspaces: [] }
    await renderHome()
    expect(await screen.findByText('No projects yet')).toBeTruthy()
  })

  it('never says workspace or organization', async () => {
    await renderHome()
    await screen.findByRole('list', { name: 'Recent' })
    expect(document.body.textContent).not.toMatch(/workspace|organization/i)
  })
  it('a fixed Start tab shows Start without closing the terminals', async () => {
    await renderHome()
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab(''))
    const start = screen.getByRole('tab', { name: 'Start' })
    expect(screen.queryByRole('button', { name: 'Close Start' })).toBeNull()
    expect(start.getAttribute('aria-selected')).toBe('false')
    fireEvent.click(start)
    expect(screen.getByRole('tab', { name: 'Start' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('New project…')).toBeTruthy()
    expect(terminal.getState().tabs).toHaveLength(1)
    fireEvent.click(screen.getByRole('tab', { name: /Shell/ }))
    expect(screen.getByRole('tab', { name: 'Start' }).getAttribute('aria-selected')).toBe('false')
    expect(screen.queryByText('New project…')).toBeNull()
  })

  it('revealDesk hides Start while keeping its terminal session', async () => {
    await renderHome()
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab(''))
    fireEvent.click(screen.getByRole('tab', { name: 'Start' }))
    act(() => terminal.revealDesk())
    expect(screen.getByRole('tab', { name: 'Start' }).getAttribute('aria-selected')).toBe('false')
    expect(terminal.getState().activeId).toBe('term-1')
  })

  it('opening a terminal while Start is picked shows the new terminal', async () => {
    await renderHome()
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab(''))
    fireEvent.click(screen.getByRole('tab', { name: 'Start' }))
    await act(() => terminal.openTab('codex'))
    expect(screen.getByRole('tab', { name: 'Codex' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close Codex' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Start' }).getAttribute('aria-selected')).toBe('false')
    expect(screen.queryByText('New project…')).toBeNull()
  })

  it('keeps the account button in the title bar, not over the content', async () => {
    await renderHome()
    const bar = screen.getByRole('banner', { name: 'Title bar' })
    expect(within(bar).getByRole('button', { name: 'Account' })).toBeTruthy()
  })

  it('Settings closes with Escape or from the same menu, back to Start', async () => {
    await renderHome()
    const open = () => {
      fireEvent.click(within(screen.getByRole('banner', { name: 'Title bar' })).getByRole('button', { name: 'Account' }))
      return screen.getByRole('menu', { name: 'Account' })
    }
    fireEvent.click(within(open()).getByRole('menuitem', { name: 'Settings' }))
    expect(screen.getByRole('navigation', { name: 'Settings sections' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull()
    expect(screen.getByText('New project…')).toBeTruthy()

    fireEvent.click(within(open()).getByRole('menuitem', { name: 'Settings' }))
    fireEvent.click(within(open()).getByRole('menuitem', { name: 'Close settings' }))
    expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull()
  })
})

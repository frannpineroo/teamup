import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionStatus } from './client/types'
import { bootWorkspace, freshClient } from './test/boot'

vi.mock('./client', async () => (await import('./test/fakeClient')).clientMockFactory())
// xterm needs a real canvas; the shell only cares which terminal is shown.
vi.mock('./shared/components/TerminalView', () => ({
  TerminalView: ({ tab, visible }: { tab: { id: string }; visible: boolean }) => <div data-testid={`terminal-${tab.id}`} hidden={!visible} />,
}))

async function renderApp() {
  const client = await freshClient()
  const { WorkspaceProvider } = await import('./store/workspace')
  const { TestSession } = await import('./test/testSession')
  const { default: App } = await import('./App')
  render(
    <TestSession>
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>
    </TestSession>,
  )
  await waitFor(() => expect(screen.getByRole('navigation', { name: 'Views' })).toBeTruthy())
  return client
}

it('clicking a worktree while a file is open shows its Desk', async () => {
  const client = await freshClient()
  client.worktrees.stored = [
    { path: '/repo', name: 'main', branch: 'main', head: 's', main: true },
    { path: '/empty', name: 'empty', branch: 'empty', head: 's', main: false },
  ]
  const ctx = await bootWorkspace({}, async () => {
    const { default: App } = await import('./App')
    return <App />
  }, { client })
  await screen.findByRole('group', { name: 'empty' })
  act(() => ctx.store.openFile('src/example.ts'))
  expect(ctx.store.filePath).toBe('src/example.ts')
  fireEvent.click(within(screen.getByRole('group', { name: 'empty' })).getByRole('button', { name: /^empty/ }))
  await waitFor(() => expect(ctx.store.filePath).toBeNull())
  expect(screen.getByRole('region', { name: 'Desk' }).hidden).toBe(false)
  expect(client.terminal.open).not.toHaveBeenCalled()
})

const rail = () => within(screen.getByRole('navigation', { name: 'Views' }))

it('Home consumes app shortcuts without opening project panes or search', async () => {
  const client = await freshClient()
  const { Home } = await import('./views/Home')
  const { TestSession } = await import('./test/testSession')
  render(<TestSession><Home /></TestSession>)
  await screen.findByRole('button', { name: 'New shell' })
  for (const init of [
    { code: 'KeyE' },
    { code: 'KeyD', shiftKey: true },
    { code: 'KeyP' },
    { code: 'KeyW' },
  ]) {
    const event = new KeyboardEvent('keydown', { metaKey: true, cancelable: true, ...init })
    act(() => { window.dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(true)
  }
  expect(document.querySelector('aside.sidebar, aside.right-panel, [role=dialog]')).toBeNull()
  expect(client.terminal.open).not.toHaveBeenCalled()
  expect(client.terminal.close).not.toHaveBeenCalled()
})

describe('shell (R1)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('has the native titlebar controls without fake window buttons', async () => {
    await renderApp()
    expect(screen.getByRole('banner', { name: 'Title bar' })).toBeTruthy()
    expect(document.querySelector('.lights, .crumbs, .connection-dot')).toBeNull()
  })

  it('rail: Desk, Overview, Tasks, Reviews, Team, then Panel and Settings; marks the current view', async () => {
    await renderApp()
    const names = rail().getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['Desk', 'Overview', 'Tasks', 'Reviews', 'Team', 'Database', 'Account'])
    expect(rail().getByRole('button', { name: 'Desk' }).getAttribute('aria-current')).toBe('page')
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    expect(rail().getByRole('button', { name: 'Tasks' }).getAttribute('aria-current')).toBe('page')
    expect(rail().getByRole('button', { name: 'Desk' }).getAttribute('aria-current')).toBeNull()
  })

  it('Panel opens and closes the right panel and remembers it', async () => {
    await renderApp()
    const panel = within(screen.getByRole('banner', { name: 'Title bar' })).getByRole('button', { name: 'Toggle panel' })
    expect(panel.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('aside.right-panel')).toBeNull()
    fireEvent.click(panel)
    expect(document.querySelector('aside.right-panel')).not.toBeNull()
    document.body.innerHTML = ''
    await renderApp()
    expect(document.querySelector('aside.right-panel')).not.toBeNull()
  })

  it('shows the task search and designed filter buttons', async () => {
    await renderApp()
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    expect(screen.getByRole('textbox', { name: 'Search' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sort' })).toBeTruthy()
    expect(screen.queryByLabelText('Status')).toBeNull()
  })

  it('Overview has no sidebar; the other views do', async () => {
    await renderApp()
    fireEvent.click(rail().getByRole('button', { name: 'Overview' }))
    expect(document.querySelector('aside.sidebar')).toBeNull()
    expect(document.querySelector('.body.no-sidebar')).not.toBeNull()
    fireEvent.click(rail().getByRole('button', { name: 'Team' }))
    expect(document.querySelector('aside.sidebar')).not.toBeNull()
  })

  it('Search in the sidebar opens the palette', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: /^Search/ }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('clicking the current view toggles the sidebar; another view keeps it as it is', async () => {
    await renderApp()
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    expect(document.querySelector('aside.sidebar')).not.toBeNull()
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    expect(document.querySelector('aside.sidebar')).toBeNull()
    fireEvent.click(rail().getByRole('button', { name: 'Team' }))
    expect(document.querySelector('aside.sidebar')).toBeNull()
    fireEvent.click(rail().getByRole('button', { name: 'Team' }))
    expect(document.querySelector('aside.sidebar')).not.toBeNull()
  })

  it('collapses the sidebar and remembers it', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle sidebar' }))
    expect(document.querySelector('.sidebar')).toBeNull()
    document.body.innerHTML = ''
    await renderApp()
    expect(document.querySelector('.sidebar')).toBeNull()
    fireEvent.click(rail().getByRole('button', { name: 'Desk' }))
    expect(document.querySelector('.sidebar')).not.toBeNull()
  })

  it('⌘E toggles the sidebar, also from a text field', async () => {
    await renderApp()
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    const search = screen.getByRole('textbox', { name: 'Search' })
    search.focus()
    expect(document.querySelector('aside.sidebar')).not.toBeNull()
    fireEvent.keyDown(search, { metaKey: true, code: 'KeyE' })
    expect(document.querySelector('aside.sidebar')).toBeNull()
    fireEvent.keyDown(search, { metaKey: true, code: 'KeyE' })
    expect(document.querySelector('aside.sidebar')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Toggle sidebar' }).title).toBe('Toggle sidebar ⌘E')
  })

  it('⌘⇧D toggles the right panel, including with a dialog open', async () => {
    await renderApp()
    expect(document.querySelector('aside.right-panel')).toBeNull()
    fireEvent.keyDown(window, { metaKey: true, shiftKey: true, code: 'KeyD' })
    expect(document.querySelector('aside.right-panel')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Search/ }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('dialog'), { metaKey: true, shiftKey: true, code: 'KeyD' })
    expect(document.querySelector('aside.right-panel')).toBeNull()
    expect(screen.getByRole('button', { name: 'Toggle panel' }).title).toBe('Toggle panel ⌘⇧D')
  })

  it('still renders with defaults when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    await renderApp()
    expect(document.querySelector('.sidebar')).not.toBeNull()
    expect(document.querySelector('aside.right-panel')).toBeNull()
    fireEvent.click(within(screen.getByRole('banner', { name: 'Title bar' })).getByRole('button', { name: 'Toggle panel' }))
    expect(document.querySelector('aside.right-panel')).not.toBeNull()
  })

  it('shows a connection notice only while the connection is not live', async () => {
    const client = await renderApp()
    expect(screen.queryByRole('status', { name: 'Connection' })).toBeNull()
    const cases: [ConnectionStatus, string][] = [
      ['offline', 'Offline'],
      ['connecting', 'Reconnecting…'],
      ['syncing', 'Syncing…'],
      ['error', 'Connection error'],
    ]
    for (const [status, text] of cases) {
      act(() => client.handlers!.onStatus(status))
      expect(screen.getByRole('status', { name: 'Connection' }).textContent).toBe(text)
    }
    act(() => client.handlers!.onStatus('live'))
    expect(screen.queryByRole('status', { name: 'Connection' })).toBeNull()
  })
})

describe('terminal isolation (6a)', () => {
  it('terminal output does not re-render the workspace', async () => {
    vi.resetModules()
    let sidebarRenders = 0
    let overviewRenders = 0
    vi.doMock('./shared/components/Sidebar', async (importOriginal) => {
      const real = await importOriginal<typeof import('./shared/components/Sidebar')>()
      return {
        Sidebar: () => {
          sidebarRenders += 1
          return real.Sidebar()
        },
      }
    })
    vi.doMock('./views/Overview', async (importOriginal) => {
      const real = await importOriginal<typeof import('./views/Overview')>()
      return {
        ...real,
        Overview: () => {
          overviewRenders += 1
          return real.Overview()
        },
      }
    })
    // A stand-in view that consumes the output the way xterm does: straight from the client.
    vi.doMock('./shared/components/TerminalView', async () => {
      const { useEffect } = await import('react')
      const { client } = await import('./client')
      return {
        TerminalView: ({ tab }: { tab: { id: string } }) => {
          useEffect(() => client.terminal.onData(tab.id, () => {}), [tab.id])
          return null
        },
      }
    })
    const { installFakeClient } = await import('./test/fakeClient')
    const client = installFakeClient()
    const { WorkspaceProvider } = await import('./store/workspace')
    const { TestSession } = await import('./test/testSession')
    const { default: App } = await import('./App')
    const { terminal } = await import('./store/terminal')
    render(
      <TestSession>
      <WorkspaceProvider>
        <App />
      </WorkspaceProvider>
      </TestSession>,
    )
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Views' })).toBeTruthy())
    await act(() => terminal.openTab(''))
    const before = { sidebar: sidebarRenders, overview: overviewRenders }
    expect(before.sidebar).toBeGreaterThan(0)
    act(() => {
      for (let i = 0; i < 50; i++) client.terminalRouter.data('term-1', new TextEncoder().encode(`line ${i}\r\n`))
    })
    expect({ sidebar: sidebarRenders, overview: overviewRenders }).toEqual(before)
    vi.doUnmock('./shared/components/Sidebar')
    vi.doUnmock('./views/Overview')
    vi.doUnmock('./shared/components/TerminalView')
  })
})

describe('Desk (R1)', () => {
  // The isolation test above unmocks TerminalView when it ends; mock it again.
  beforeEach(() => {
    vi.doMock('./shared/components/TerminalView', () => ({
      TerminalView: ({ tab, visible }: { tab: { id: string }; visible: boolean }) => <div data-testid={`terminal-${tab.id}`} hidden={!visible} />,
    }))
  })

  it('starts on Desk and Ctrl+` goes to the previous view and back', async () => {
    await renderApp()
    expect(screen.getByRole('region', { name: 'Desk' }).hidden).toBe(false)
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    expect(document.querySelector<HTMLElement>('.desk')!.hidden).toBe(true)
    act(() => void fireEvent.keyDown(window, { key: '`', ctrlKey: true }))
    expect(screen.getByRole('region', { name: 'Desk' }).hidden).toBe(false)
    act(() => void fireEvent.keyDown(window, { key: '`', ctrlKey: true }))
    expect(screen.getByRole('heading', { name: 'Tasks' })).toBeTruthy()
  })

  it('opening a terminal from another view shows Desk with it', async () => {
    await renderApp()
    const { terminal } = await import('./store/terminal')
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    await act(() => terminal.openTab(''))
    expect(screen.getByRole('region', { name: 'Desk' }).hidden).toBe(false)
    expect((screen.getByTestId('terminal-term-1') as HTMLElement).hidden).toBe(false)
  })

  it('keeps the terminal node when leaving Desk and coming back', async () => {
    await renderApp()
    const { terminal } = await import('./store/terminal')
    await act(() => terminal.openTab(''))
    const node = screen.getByTestId('terminal-term-1')
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    expect((node as HTMLElement).hidden).toBe(true)
    act(() => terminal.select('term-1'))
    expect(screen.getByTestId('terminal-term-1')).toBe(node)
    expect((node as HTMLElement).hidden).toBe(false)
  })
})


it('has one titlebar toggle per pane and no duplicate in the sidebar', async () => {
  localStorage.setItem('teamup.pane.sidebar', '300')
  await renderApp()
  expect(screen.queryByRole('button', { name: 'Collapse sidebar' })).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Toggle sidebar' })).toHaveLength(1)
  expect(screen.getAllByRole('button', { name: 'Toggle panel' })).toHaveLength(1)
  expect((document.querySelector('.body') as HTMLElement).style.gridTemplateColumns).toContain('300px')
})

it('⌘T from Tasks reveals Desk before anchoring its menu; palette blocks closing', async () => {
  await renderApp()
  const { terminal } = await import('./store/terminal')
  await act(() => terminal.openTab(''))
  fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    return { bottom: this.closest('.desk')?.hasAttribute('hidden') ? 0 : 80, left: 20 } as DOMRect
  })
  fireEvent.keyDown(window, { metaKey: true, code: 'KeyT' })
  const menu = await screen.findByRole('menu', { name: 'New terminal' })
  expect(document.querySelector<HTMLElement>('.desk')!.hidden).toBe(false)
  expect(Number.parseFloat(menu.style.top)).toBe(84)
  fireEvent.keyDown(document, { key: 'Escape' })
  rect.mockRestore()
  fireEvent.keyDown(window, { metaKey: true, key: 'k' })
  fireEvent.keyDown(window, { metaKey: true, code: 'KeyW' })
  expect(terminal.getState().tabs).toHaveLength(1)
})

it('outside Desk ⌘D and ⌘2 reveal and act, while close shortcuts do nothing', async () => {
  await renderApp()
  const { terminal } = await import('./store/terminal')
  await act(() => terminal.openTab(''))
  await act(() => terminal.openTab(''))
  fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
  fireEvent.keyDown(window, { metaKey: true, code: 'KeyW' })
  fireEvent.keyDown(window, { metaKey: true, shiftKey: true, code: 'KeyW' })
  expect(terminal.getState().tabs).toHaveLength(2)
  fireEvent.keyDown(window, { metaKey: true, code: 'Digit2' })
  expect(document.querySelector<HTMLElement>('.desk')!.hidden).toBe(false)
  expect(terminal.getState().activeId).toBe('term-2')
  fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
  fireEvent.keyDown(window, { metaKey: true, code: 'KeyD' })
  await waitFor(() => expect(terminal.getState().tabs).toHaveLength(3))
  expect(document.querySelector<HTMLElement>('.desk')!.hidden).toBe(false)
})

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { freshClient } from './test/boot'

vi.mock('./client', async () => (await import('./test/fakeClient')).clientMockFactory())
// xterm needs a real canvas; the shell only cares which terminal is shown.
vi.mock('./shared/components/TerminalView', () => ({
  TerminalView: ({ tab, visible }: { tab: { id: string }; visible: boolean }) => <div data-testid={`terminal-${tab.id}`} hidden={!visible} />,
}))

async function renderApp() {
  await freshClient()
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
  await waitFor(() => expect(screen.getByTestId('connection')).toBeTruthy())
}

const rail = () => within(screen.getByRole('navigation', { name: 'Views' }))

describe('shell (R1)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('starts with the right panel closed and opens it on demand', async () => {
    await renderApp()
    const toggle = screen.getByRole('button', { name: 'Toggle side panel' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('aside.panel')).toBeNull()
    fireEvent.click(toggle)
    expect(document.querySelector('aside.panel')).not.toBeNull()
  })

  it('remembers the right panel across mounts', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle side panel' }))
    document.body.innerHTML = ''
    await renderApp()
    expect(document.querySelector('aside.panel')).not.toBeNull()
  })

  it('rail: Desk first, marks the current view, Settings at the bottom', async () => {
    await renderApp()
    const names = rail().getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['Desk', 'Overview', 'Tasks', 'Project', 'Team', 'Activity', 'Settings'])
    expect(rail().getByRole('button', { name: 'Desk' }).getAttribute('aria-current')).toBe('page')
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    expect(rail().getByRole('button', { name: 'Tasks' }).getAttribute('aria-current')).toBe('page')
    expect(rail().getByRole('button', { name: 'Desk' }).getAttribute('aria-current')).toBeNull()
  })

  it('exposes the task filter as tabs', async () => {
    await renderApp()
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toContain('Backlog')
    expect(tabs.filter((t) => t.getAttribute('aria-selected') === 'true')).toHaveLength(1)
  })

  it('Search in the sidebar opens the palette; no user in the titlebar', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: /^Search/ }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(document.querySelector('.titlebar .me')).toBeNull()
  })

  it('collapses the sidebar to the rail and remembers it', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(document.querySelector('.sidebar')).toBeNull()
    document.body.innerHTML = ''
    await renderApp()
    expect(document.querySelector('.sidebar')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(document.querySelector('.sidebar')).not.toBeNull()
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
    expect(document.querySelector('aside.panel')).toBeNull()
    expect(screen.getByRole('region', { name: 'Terminals' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle side panel' }))
    expect(document.querySelector('aside.panel')).not.toBeNull()
  })

  it('the connection dot keeps its status', async () => {
    await renderApp()
    const dot = screen.getByTestId('connection')
    expect(dot.getAttribute('data-status')).toBe('live')
    expect(dot.getAttribute('aria-label')).toBe('Live')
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
          return real.Sidebar({ onCollapse() {} })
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
    await waitFor(() => expect(screen.getByTestId('connection')).toBeTruthy())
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

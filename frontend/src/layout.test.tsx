import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { freshClient } from './test/boot'

vi.mock('./client', async () => (await import('./test/fakeClient')).clientMockFactory())
// xterm needs a real canvas; the shell only cares which terminal is shown.
vi.mock('./components/TerminalView', () => ({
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

describe('context panel toggle (7.10)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  it('shows the panel by default and hides it on demand', async () => {
    await renderApp()
    const toggle = screen.getByRole('button', { name: 'Toggle side panel' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('aside.panel')).not.toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('aside.panel')).toBeNull()
    expect(document.querySelector('.body')?.classList.contains('no-panel')).toBe(true)
  })

  it('remembers the choice across mounts', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle side panel' }))
    document.body.innerHTML = ''
    await renderApp()
    expect(screen.getByRole('button', { name: 'Toggle side panel' }).getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('aside.panel')).toBeNull()
  })

  it('still renders when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle side panel' }))
    expect(document.querySelector('aside.panel')).toBeNull()
    vi.restoreAllMocks()
  })
})

describe('navigation semantics (7.16)', () => {
  it('marks the current view in the sidebar', async () => {
    await renderApp()
    const nav = within(document.querySelector<HTMLElement>('.sidebar')!)
    expect(nav.getByRole('button', { name: 'Overview' }).getAttribute('aria-current')).toBeNull()
    expect(nav.getByRole('button', { name: 'Tasks' }).getAttribute('aria-current')).toBeNull()
    fireEvent.click(nav.getByRole('button', { name: 'Tasks' }))
    expect(nav.getByRole('button', { name: 'Tasks' }).getAttribute('aria-current')).toBe('page')
  })

  it('exposes the task filter as tabs', async () => {
    await renderApp()
    fireEvent.click(within(document.querySelector<HTMLElement>('.sidebar')!).getByRole('button', { name: 'Tasks' }))
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toContain('Backlog')
    expect(tabs.filter((t) => t.getAttribute('aria-selected') === 'true')).toHaveLength(1)
  })
})


describe('terminal isolation (6a)', () => {
  it('terminal output does not re-render the workspace', async () => {
    vi.resetModules()
    let sidebarRenders = 0
    let overviewRenders = 0
    vi.doMock('./components/Sidebar', async (importOriginal) => {
      const real = await importOriginal<typeof import('./components/Sidebar')>()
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
    vi.doMock('./components/TerminalView', async () => {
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
    vi.doUnmock('./components/Sidebar')
    vi.doUnmock('./views/Overview')
    vi.doUnmock('./components/TerminalView')
  })
})

describe('Desk (R1)', () => {
  const sidebar = () => within(document.querySelector<HTMLElement>('.sidebar')!)
  // The isolation test above unmocks TerminalView when it ends; mock it again.
  beforeEach(() => {
    vi.doMock('./components/TerminalView', () => ({
      TerminalView: ({ tab, visible }: { tab: { id: string }; visible: boolean }) => <div data-testid={`terminal-${tab.id}`} hidden={!visible} />,
    }))
  })

  it('starts on Desk and Ctrl+` goes to the previous view and back', async () => {
    await renderApp()
    expect(screen.getByRole('region', { name: 'Desk' }).hidden).toBe(false)
    fireEvent.click(sidebar().getByRole('button', { name: 'Tasks' }))
    expect(document.querySelector<HTMLElement>('.desk')!.hidden).toBe(true)
    act(() => void fireEvent.keyDown(window, { key: '`', ctrlKey: true }))
    expect(screen.getByRole('region', { name: 'Desk' }).hidden).toBe(false)
    act(() => void fireEvent.keyDown(window, { key: '`', ctrlKey: true }))
    expect(screen.getByRole('heading', { name: 'Tasks' })).toBeTruthy()
  })

  it('opening a terminal from another view shows Desk with it', async () => {
    await renderApp()
    const { terminal } = await import('./store/terminal')
    fireEvent.click(sidebar().getByRole('button', { name: 'Tasks' }))
    await act(() => terminal.openTab(''))
    expect(screen.getByRole('region', { name: 'Desk' }).hidden).toBe(false)
    expect((screen.getByTestId('terminal-term-1') as HTMLElement).hidden).toBe(false)
  })

  it('keeps the terminal node when leaving Desk and coming back', async () => {
    await renderApp()
    const { terminal } = await import('./store/terminal')
    await act(() => terminal.openTab(''))
    const node = screen.getByTestId('terminal-term-1')
    fireEvent.click(sidebar().getByRole('button', { name: 'Tasks' }))
    expect((node as HTMLElement).hidden).toBe(true)
    act(() => terminal.select('term-1'))
    expect(screen.getByTestId('terminal-term-1')).toBe(node)
    expect((node as HTMLElement).hidden).toBe(false)
  })
})

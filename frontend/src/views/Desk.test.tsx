import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import { session, task } from '../test/builders'
import { installFakeClient, type FakeClient } from '../test/fakeClient'
import type { SessionApi } from '../store/session'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())
// xterm needs a real canvas; these tests only care which terminal is shown.
vi.mock('../shared/components/TerminalView', () => ({
  TerminalView: ({ tab, visible }: { tab: { id: string }; visible: boolean }) => <div data-testid={`terminal-${tab.id}`} hidden={!visible} />,
}))

let client: FakeClient
beforeEach(async () => {
  client = installFakeClient()
  client.sessionValue = session()
  localStorage.clear()
  ;(await import('../store/terminal')).resetTerminalStore()
})

async function renderDesk(visible = true) {
  const { SessionCtx } = await import('../store/session')
  const { Desk } = await import('./Desk')
  const store = await import('../store/terminal')
  const api = {
    session: client.sessionValue!,
    screen: { kind: 'project', id: 'ws-1' },
    notice: null,
    openProject: vi.fn(),
    goHome: vi.fn(),
    lost: vi.fn(),
    closeProject: vi.fn(),
    refresh: vi.fn(),
    clearNotice: vi.fn(),
    signOut: vi.fn(),
  } as unknown as SessionApi
  const tree = (v: boolean) => (
    <SessionCtx.Provider value={api}>
      <Desk visible={v} />
    </SessionCtx.Provider>
  )
  const view = render(tree(visible))
  return { ...store, rerender: (v: boolean) => view.rerender(tree(v)) }
}

describe('Desk', () => {
  it('a worktree with no tabs shows the empty Desk and opens there', async () => {
    const client = await freshClient()
    client.worktrees.stored = [
      { path: '/repo', name: 'main', branch: 'main', head: 's', main: true },
      { path: '/empty', name: 'empty', branch: 'empty', head: 's', main: false },
    ]
    await bootWorkspace({}, async () => {
      const { Desk } = await import('./Desk')
      return <Desk visible empty="project" />
    }, { client })
    const { terminal } = await import('../store/terminal')
    await waitFor(() => expect(terminal.getState().known).toContain('/empty'))
    await act(() => terminal.openTab('', 80, 24, undefined, 'main terminal', '/repo'))
    act(() => terminal.selectWorktree('/empty'))
    expect(screen.queryByRole('tab', { name: /main terminal/ })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Shell' }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenLastCalledWith('', '', 80, 24, undefined, '/empty'))
    expect(terminal.getState().selected).toBe('/empty')
  })

  it("shows only the selected worktree's tabs", async () => {
    const { terminal } = await renderDesk()
    act(() => terminal.setWorktrees([{ path: '/a', main: true }, { path: '/b', main: false }]))
    await act(async () => {
      await terminal.openTab('', 80, 24, undefined, 'A terminal', '/a')
      await terminal.openTab('', 80, 24, undefined, 'B terminal', '/b')
    })
    expect(screen.queryByRole('tab', { name: /A terminal/ })).toBeNull()
    expect(screen.getByRole('tab', { name: /B terminal/ })).toBeTruthy()
    act(() => terminal.selectWorktree('/a'))
    expect(screen.getByRole('tab', { name: /A terminal/ })).toBeTruthy()
    expect(screen.queryByRole('tab', { name: /B terminal/ })).toBeNull()
  })

  it('keeps every terminal mounted across worktrees', async () => {
    const { terminal } = await renderDesk()
    act(() => terminal.setWorktrees([{ path: '/a', main: true }, { path: '/b', main: false }]))
    await act(() => terminal.openTab('', 80, 24, undefined, 'A terminal', '/a'))
    const node = screen.getByTestId('terminal-term-1')
    await act(() => terminal.openTab('', 80, 24, undefined, 'B terminal', '/b'))
    expect(screen.getByTestId('terminal-term-1')).toBe(node)
    expect(node.hidden).toBe(true)
    act(() => terminal.selectWorktree('/a'))
    expect(screen.getByTestId('terminal-term-1')).toBe(node)
    expect(node.hidden).toBe(false)
    expect(screen.getByTestId('terminal-term-2').hidden).toBe(true)
  })

  it("selecting a worktree with no tabs keeps A's terminals mounted", async () => {
    const { terminal } = await renderDesk()
    act(() => terminal.setWorktrees([{ path: '/a', main: true }, { path: '/b', main: false }]))
    await act(() => terminal.openTab('', 80, 24, undefined, 'A terminal', '/a'))
    const node = screen.getByTestId('terminal-term-1')
    const body = node.parentElement
    act(() => terminal.selectWorktree('/b'))
    expect(screen.getByTestId('terminal-term-1')).toBe(node)
    expect(node.parentElement).toBe(body)
    expect(body?.hidden).toBe(true)
    expect(screen.queryByRole('tab', { name: /A terminal/ })).toBeNull()
    expect(await screen.findByRole('button', { name: 'New shell' })).toBeTruthy()
    act(() => terminal.selectWorktree('/a'))
    expect(screen.getByTestId('terminal-term-1')).toBe(node)
  })

  it('marks a waiting tab, and only that one, in its name', async () => {
    const client = await freshClient()
    client.worktrees.stored = [{ path: '/login', name: 'login', branch: 'login', head: 's', main: true }]
    await bootWorkspace({}, async () => {
      const { Desk } = await import('./Desk')
      return <Desk visible empty="project" />
    }, { client })
    const { terminal } = await import('../store/terminal')
    await act(async () => {
      await terminal.openTab('claude', 80, 24, undefined, undefined, '/login')
      await terminal.openTab('claude', 80, 24, undefined, 'second', '/login')
    })
    act(() => terminal.markWaiting('term-1'))
    expect(screen.getByRole('tab', { name: 'Claude Code · login, waiting' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /second/ }).getAttribute('aria-label')).toBeNull()
    expect(document.querySelectorAll('.tab-waiting')).toHaveLength(1)
  })

  it('follows task title edits until the terminal is manually renamed', async () => {
    const client = await freshClient()
    client.worktrees.stored = [{ path: '/login', name: 'login', branch: 'login', head: 's', main: true }]
    const workspace = await bootWorkspace({ tasks: [task('task-12', { title: 'Fix login', seq: 12 })] }, async () => {
      const { Desk } = await import('./Desk')
      return <Desk visible empty="project" />
    }, { client })
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12, title: 'Fix login' }, 'Fix login', '/login'))
    expect(screen.getByRole('tab', { name: 'Fix login' })).toBeTruthy()
    act(() => {
      workspace.store.dispatch({ type: 'update-task', taskId: 'task-12', patch: { title: 'Fix authentication' } })
      client.echo(client.mutated.at(-1)!)
    })
    expect(screen.getByRole('tab', { name: 'Fix authentication' })).toBeTruthy()
    act(() => terminal.rename('term-1', 'My agent'))
    act(() => {
      workspace.store.dispatch({ type: 'update-task', taskId: 'task-12', patch: { title: 'Another title' } })
      client.echo(client.mutated.at(-1)!)
    })
    expect(screen.getByRole('tab', { name: 'My agent' })).toBeTruthy()
  })

  it('tells the store whether a terminal is on screen', async () => {
    const { terminal, rerender } = await renderDesk()
    expect(terminal.getState().deskVisible).toBe(true)
    rerender(false)
    expect(terminal.getState().deskVisible).toBe(false)
  })

  it('shows Start with no terminals', async () => {
    await renderDesk()
    expect(await screen.findByRole('button', { name: 'New shell' })).toBeTruthy()
  })

  it('opens a terminal from the + menu (the menu is not clipped)', async () => {
    const { terminal } = await renderDesk()
    await act(() => terminal.openTab(''))
    fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
    const item = await screen.findByRole('menuitem', { name: /Claude Code/ })
    expect(item.closest('.tabs-bar')).toBeNull() // rendered in a portal on <body>
    fireEvent.click(item)
    expect(await screen.findByRole('tab', { name: /Claude Code/ })).toBeTruthy()
    expect((screen.getByTestId('terminal-term-2') as HTMLElement).hidden).toBe(false)
    expect((screen.getByTestId('terminal-term-1') as HTMLElement).hidden).toBe(true)
  })

  it('renames a tab on double click', async () => {
    const { terminal } = await renderDesk()
    await act(() => terminal.openTab(''))
    fireEvent.doubleClick(screen.getByRole('tab', { name: /Shell/ }))
    const input = screen.getByRole('textbox', { name: 'Terminal name' })
    fireEvent.change(input, { target: { value: 'server' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('tab', { name: /server/ })).toBeTruthy()
  })

  it('Escape cancels a rename', async () => {
    const { terminal } = await renderDesk()
    await act(() => terminal.openTab(''))
    fireEvent.doubleClick(screen.getByRole('tab', { name: /Shell/ }))
    const input = screen.getByRole('textbox', { name: 'Terminal name' })
    fireEvent.change(input, { target: { value: 'server' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.getByRole('tab', { name: /Shell/ })).toBeTruthy()
  })

  it('asks before closing a running terminal and closes an idle one right away', async () => {
    const { terminal } = await renderDesk()
    await act(() => terminal.openTab('claude'))
    await act(() => terminal.openTab(''))
    client.terminal.list.mockResolvedValue([{ id: 'term-1', cli: 'claude', title: 'Claude Code', active: true }])
    fireEvent.click(screen.getByRole('button', { name: 'Close Claude Code' }))
    await screen.findByRole('dialog', { name: 'Close terminal' })
    expect(client.terminal.close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await vi.waitFor(() => expect(client.terminal.close).toHaveBeenCalledWith('term-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Close Shell' }))
    await vi.waitFor(() => expect(client.terminal.close).toHaveBeenCalledWith('term-2'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('goes back to Start when the last program exits, with no notice', async () => {
    const { terminal } = await renderDesk()
    await act(() => terminal.openTab(''))
    act(() => terminal.exited('term-1'))
    expect(await screen.findByRole('button', { name: 'New shell' })).toBeTruthy()
    expect(screen.queryByText(/exited/)).toBeNull()
  })

  it('keeps terminals mounted but hidden when not visible', async () => {
    const { terminal, rerender } = await renderDesk(true)
    await act(() => terminal.openTab(''))
    const node = screen.getByTestId('terminal-term-1')
    rerender(false)
    expect(screen.getByTestId('terminal-term-1')).toBe(node)
    expect((node as HTMLElement).hidden).toBe(true)
  })

  it('shows the open error with Retry', async () => {
    const { terminal } = await renderDesk()
    client.terminal.open.mockRejectedValueOnce(new Error('could not start the terminal'))
    await act(() => terminal.openTab(''))
    await screen.findByText('could not start the terminal')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('tab', { name: /Shell/ })).toBeTruthy()
  })
})

describe('Desk shortcuts', () => {
  const key = (code: string, shiftKey = false) => fireEvent.keyDown(window, { metaKey: true, code, shiftKey })
  async function grouped() {
    const result = await renderDesk()
    act(() => result.terminal.setWorktrees([{ path: '/a', main: true }, { path: '/b', main: false }]))
    for (const path of ['/a', '/b', '/a', '/b', '/b']) await act(() => result.terminal.openTab('', 80, 24, undefined, undefined, path))
    act(() => result.terminal.selectWorktree('/a'))
    return result
  }
  it('⌘1…⌘9 and circular stepping stay in the selected worktree', async () => {
    const { terminal } = await grouped()
    key('Digit1'); expect(terminal.getState().activeId).toBe('term-1')
    key('Digit3'); expect(terminal.getState().activeId).toBe('term-1')
    key('BracketRight', true); expect(terminal.getState().activeId).toBe('term-3')
    key('BracketRight', true); expect(terminal.getState().activeId).toBe('term-1')
    key('BracketLeft', true); expect(terminal.getState().activeId).toBe('term-3')
  })
  it('⌘D splits with a shell and ⌘W closes the focused pane then its tab', async () => {
    const { terminal } = await renderDesk()
    await act(() => terminal.openTab('claude'))
    key('KeyD'); await waitFor(() => expect(terminal.getState().tabs).toHaveLength(2))
    expect(terminal.getState().layouts[0].root).toMatchObject({ kind: 'split', dir: 'row' })
    expect(terminal.getState().tabs[1].cli).toBe('')
    key('KeyW'); await waitFor(() => expect(terminal.getState().tabs).toHaveLength(1))
    key('KeyW'); await waitFor(() => expect(terminal.getState().tabs).toHaveLength(0))
  })
  it('⌘⇧W asks once for running terminals and leaves B intact', async () => {
    const { terminal } = await grouped()
    client.terminal.list.mockResolvedValue(['term-1', 'term-3'].map(id => ({ id, cli: '', title: 'Shell', active: true })))
    key('KeyW', true)
    expect(await screen.findByText('2 terminals are still running. Close them anyway?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(terminal.getState().tabs.map(t => t.id)).toEqual(['term-2', 'term-4', 'term-5']))
  })
  it('failed group liveness lookup requires confirmation and preserves the other worktree', async () => {
    const { terminal } = await grouped()
    client.terminal.list.mockRejectedValueOnce(new Error('bridge unavailable'))
    await act(async () => { key('KeyW', true) })
    expect(terminal.getState().tabs.map(t => t.id)).toEqual(['term-1', 'term-2', 'term-3', 'term-4', 'term-5'])
    expect(terminal.getState().selected).toBe('/a')
    expect(await screen.findByRole('dialog', { name: 'Close terminal' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(terminal.getState().tabs).toHaveLength(5)
    key('KeyW', true)
    await waitFor(() => expect(terminal.getState().tabs.map(t => t.id)).toEqual(['term-2', 'term-4', 'term-5']))
  })
  it('Other terminals ordinal, stepping and close shortcuts isolate orphaned tabs', async () => {
    const { terminal } = await grouped()
    act(() => { terminal.setWorktrees([{ path: '/b', main: true }]); terminal.selectWorktree('other') })
    key('Digit1'); expect(terminal.getState().activeId).toBe('term-1')
    key('Digit3'); expect(terminal.getState().activeId).toBe('term-1')
    key('BracketLeft', true); expect(terminal.getState().activeId).toBe('term-3')
    key('BracketRight', true); expect(terminal.getState().activeId).toBe('term-1')
    key('BracketRight', true); expect(terminal.getState().activeId).toBe('term-3')
    key('KeyW'); await waitFor(() => expect(terminal.getState().tabs).toHaveLength(4))
    expect(terminal.getState().tabs.filter(t => t.worktree === '/b').map(t => t.id)).toEqual(['term-2', 'term-4', 'term-5'])
    key('KeyW', true)
    await waitFor(() => expect(terminal.getState().tabs.map(t => t.id)).toEqual(['term-2', 'term-4', 'term-5']))
  })
  it('⌘T opens the current worktree menu', async () => {
    const { terminal } = await grouped()
    key('KeyT'); fireEvent.click(await screen.findByRole('menuitem', { name: 'Shell' }))
    await waitFor(() => expect(terminal.getState().tabs).toHaveLength(6))
    expect(terminal.getState().tabs[5].worktree).toBe('/a')
  })
  it('outside Desk close does nothing while navigation reveals it', async () => {
    const { terminal, rerender } = await grouped()
    rerender(false); key('KeyW'); key('KeyW', true)
    expect(terminal.getState().tabs).toHaveLength(5)
    const before = terminal.getState().reveal
    key('Digit1'); expect(terminal.getState().reveal).toBeGreaterThan(before)
    expect(terminal.getState().activeId).toBe('term-1')
  })
})

it("shows only the current project's sessions", async () => {
  const { terminal } = await renderDesk()
  act(() => terminal.setProject('P1'))
  await act(() => terminal.openTab('claude'))
  act(() => terminal.setProject('P2'))
  await act(() => terminal.openTab('codex'))
  expect(screen.queryByTestId('terminal-term-1')).toBeNull()
  expect(screen.getByTestId('terminal-term-2')).toBeTruthy()
  act(() => terminal.setProject('P1'))
  expect(screen.getByTestId('terminal-term-1')).toBeTruthy()
  expect(screen.queryByTestId('terminal-term-2')).toBeNull()
  expect(client.terminal.close).not.toHaveBeenCalled()
})

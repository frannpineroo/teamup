import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { session } from '../test/builders'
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
  it('marks a waiting tab, and only that one, in its name', async () => {
    const { terminal } = await renderDesk()
    await act(async () => {
      await terminal.openTab('claude')
      await terminal.openTab('claude', 80, 24, undefined, 'second')
    })
    act(() => terminal.markWaiting('term-1'))
    expect(screen.getByRole('tab', { name: 'Claude Code, waiting' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /second/ }).getAttribute('aria-label')).toBeNull()
    expect(document.querySelectorAll('.tab-waiting')).toHaveLength(1)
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

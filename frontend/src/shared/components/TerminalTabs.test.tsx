import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { installFakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
// The canvas-backed xterm is external to tab ordering; retain a mounted session node.
vi.mock('./TerminalView', () => ({ TerminalView: ({ tab }: { tab: { id: string } }) => <div data-testid={tab.id} /> }))

beforeEach(async () => {
  installFakeClient()
  ;(await import('../../store/worktrees')).resetWorktreesStore()
  ;(await import('../../store/terminal')).resetTerminalStore()
})

async function setup() {
  const { terminal } = await import('../../store/terminal')
  terminal.setWorktrees([{ path: '/w/a', main: true }, { path: '/w/b', main: false }])
  await terminal.openTab('claude', 80, 24, undefined, undefined, '/w/a')
  await terminal.openTab('codex', 80, 24, undefined, undefined, '/w/a')
  return terminal
}

it('shows an icon, automatic title and close action for each tab, with waiting status', async () => {
  const terminal = await setup()
  terminal.markWaiting('term-1')
  const { TerminalTabs } = await import('./TerminalTabs')
  const close = vi.fn()
  render(<TerminalTabs group="/w/a" worktreeName="login" onClose={close} />)
  const claude = screen.getByRole('tab', { name: 'Claude Code · login, waiting' })
  expect(claude.querySelector('.agent-icon')?.textContent).toBe('C')
  expect(claude.querySelector('.tab-waiting')).toBeTruthy()
  expect(screen.getByRole('tab', { name: 'Codex · login' }).querySelector('.agent-icon')?.textContent).toBe('X')
  fireEvent.click(screen.getByRole('button', { name: 'Close Claude Code · login' }))
  expect(close).toHaveBeenCalledWith(terminal.getState().tabs[0])
  expect(screen.getByRole('button', { name: 'Close Codex · login' })).toBeTruthy()
})

it('the + menu opens a terminal in the bar group', async () => {
  const terminal = await setup()
  terminal.selectWorktree('/w/b')
  const { TerminalTabs } = await import('./TerminalTabs')
  render(<TerminalTabs group="/w/a" onClose={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: /Claude Code/ }))
  await vi.waitFor(() => expect(terminal.getState().tabs.at(-1)?.worktree).toBe('/w/a'))
})

it('dragging a tab onto another reorders them and preserves its mounted terminal node', async () => {
  await setup()
  const { Desk } = await import('../../views/Desk')
  render(<Desk visible />)
  const node = screen.getByTestId('term-2')
  const tabs = screen.getAllByRole('tab')
  fireEvent.dragStart(tabs[1].closest('.tabs-item')!)
  fireEvent.dragOver(tabs[0].closest('.tabs-item')!)
  fireEvent.drop(tabs[0].closest('.tabs-item')!)
  expect(within(screen.getByRole('tablist')).getAllByRole('tab').map((t) => t.textContent)).toEqual(['XCodex', 'CClaude Code'])
  expect(screen.getByTestId('term-2')).toBe(node)
  expect(Array.from(node.closest('.terminal-body')!.querySelectorAll('[data-testid]')).map((el) => el.getAttribute('data-testid'))).toEqual(['term-1', 'term-2'])
})

it('double click renames the tab and keeps the new title', async () => {
  const terminal = await setup()
  const { TerminalTabs } = await import('./TerminalTabs')
  const view = render(<TerminalTabs group="/w/a" worktreeName="login" onClose={() => {}} />)
  fireEvent.doubleClick(screen.getByRole('tab', { name: 'Claude Code · login' }))
  const input = screen.getByRole('textbox', { name: 'Terminal name' })
  expect((input as HTMLInputElement).value).toBe('Claude Code · login')
  fireEvent.change(input, { target: { value: 'My agent' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  view.rerender(<TerminalTabs group="/w/a" worktreeName="renamed worktree" onClose={() => {}} />)
  expect(screen.getByRole('tab', { name: 'My agent' })).toBeTruthy()
  expect(terminal.getState().tabs[0].named).toBe(true)
  act(() => terminal.markWaiting('term-1'))
  expect(screen.getByRole('tab', { name: 'My agent, waiting' })).toBeTruthy()
})

it.each([['cursor', 'A'], ['gemini', 'G'], ['opencode', 'O']])('shows the %s agent monogram', async (cli, monogram) => {
  const { terminal } = await import('../../store/terminal')
  await terminal.openTab(cli)
  const { TerminalTabs } = await import('./TerminalTabs')
  render(<TerminalTabs group="" onClose={() => {}} />)
  expect(screen.getByRole('tab').querySelector('.agent-icon')?.textContent).toBe(monogram)
})

it('shows the terminal icon for a shell', async () => {
  const { terminal } = await import('../../store/terminal')
  await terminal.openTab('')
  const { TerminalTabs } = await import('./TerminalTabs')
  render(<TerminalTabs group="" onClose={() => {}} />)
  expect(screen.getByRole('tab', { name: 'Shell' }).querySelector('.agent-icon svg')).toBeTruthy()
})

it('an agent tab shows no state until Go reports one and clears it on shell return', async () => {
  const terminal = await setup()
  const { currentFakeClient } = await import('../../test/fakeClient')
  const { alerts } = await import('../../store/alerts')
  const stop = alerts.start()
  const { TerminalTabs } = await import('./TerminalTabs')
  render(<TerminalTabs group="/w/a" onClose={() => {}} />)
  expect(screen.queryByRole('img', { name: 'Working' })).toBeNull()
  act(() => currentFakeClient().terminal.emitState('term-1', 'working'))
  expect(screen.getByRole('img', { name: 'Working' })).toBeTruthy()
  act(() => { currentFakeClient().terminal.emitState('term-1', 'waiting'); terminal.markWaiting('term-1') })
  expect(screen.getByRole('img', { name: 'Waiting' })).toBeTruthy()
  expect(screen.getByRole('tab', { name: /Claude Code.*waiting/ }).querySelector('.tab-waiting')).toBeTruthy()
  act(() => currentFakeClient().terminal.emitState('term-1', ''))
  expect(screen.queryByRole('img', { name: 'Waiting' })).toBeNull()
  stop()
})

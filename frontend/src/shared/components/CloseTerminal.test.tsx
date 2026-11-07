import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../../test/fakeClient'
import { useCloseTerminal } from './CloseTerminal'
import { terminal, resetTerminalStore } from '../../store/terminal'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
let client: FakeClient
beforeEach(() => { client = installFakeClient(); resetTerminalStore() })
function Close({ layout = false }: { layout?: boolean }) {
  const close = useCloseTerminal()
  return <><button onClick={() => layout ? close.requestLayout('tab-term-1') : close.requestSession(terminal.getState().tabs[0])}>Close it</button>{close.dialog}</>
}
it('requestSession confirms a live process and preserves the other worktree', async () => {
  terminal.setWorktrees([{ path: '/w/a', main: true }, { path: '/w/b', main: false }])
  await terminal.openTab('', 80, 24, undefined, 'First', '/w/a')
  await terminal.openTab('', 80, 24, undefined, 'Second', '/w/b')
  client.terminal.list.mockResolvedValue([{ ...terminal.getState().tabs[0], active: true }])
  render(<Close />)
  fireEvent.click(screen.getByRole('button', { name: 'Close it' }))
  expect(await screen.findByText('First is still running. Close it anyway?')).toBeTruthy()
  expect(terminal.getState().tabs).toHaveLength(2)
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Close' })))
  expect(terminal.getState().tabs.map((t) => t.id)).toEqual(['term-2'])
  expect(terminal.getState().selected).toBe('/w/b')
})
it('requestLayout closes a finished layout without asking', async () => {
  await terminal.openTab('')
  render(<Close layout />)
  fireEvent.click(screen.getByRole('button', { name: 'Close it' }))
  await waitFor(() => expect(terminal.getState().layouts).toEqual([]))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(client.terminal.close).toHaveBeenCalledWith('term-1')
})

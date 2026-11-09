import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
let client: FakeClient
beforeEach(async () => {
  client = installFakeClient()
  ;(await import('../../store/worktrees')).resetWorktreesStore()
  ;(await import('../../store/terminal')).resetTerminalStore()
})

async function boot() {
  const { worktrees } = await import('../../store/worktrees')
  const { terminal } = await import('../../store/terminal')
  client.worktrees.stored = ['/w/a', '/w/b'].map((path, i) => ({ path, name: path, branch: 'main', head: 's', main: i === 0 }))
  await worktrees.reload()
  const { GitErrorBanner } = await import('./GitErrorBanner')
  render(<GitErrorBanner error={{ code: 'diverged', message: 'Resolve the divergence' }} onDismiss={() => {}} onPull={() => {}} />)
  return terminal
}

it('opens in the selected worktree when only another worktree has a terminal', async () => {
  const terminal = await boot()
  await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/b'))
  act(() => terminal.selectWorktree('/w/a'))
  fireEvent.click(screen.getByRole('button', { name: 'Open terminal' }))
  await waitFor(() => expect(client.terminal.open).toHaveBeenLastCalledWith('', '', 80, 24, undefined, '/w/a'))
  expect(terminal.getState().selected).toBe('/w/a')
})

it('reveals the active layout of the selected worktree', async () => {
  const terminal = await boot()
  await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/a'))
  await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/a'))
  await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/b'))
  act(() => terminal.selectWorktree('/w/a'))
  const before = terminal.getState().reveal
  fireEvent.click(screen.getByRole('button', { name: 'Open terminal' }))
  expect(terminal.getState()).toMatchObject({ selected: '/w/a', activeId: 'term-2', reveal: before + 1 })
  expect(client.terminal.open).toHaveBeenCalledTimes(3)
})

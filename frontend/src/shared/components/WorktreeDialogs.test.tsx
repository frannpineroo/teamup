import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../../test/fakeClient'
import type { Worktree } from '../../client/types'
import { useRemoveWorktree } from './WorktreeDialogs'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
let client: FakeClient
beforeEach(async () => {
  client = installFakeClient()
  ;(await import('../../store/worktrees')).resetWorktreesStore()
  ;(await import('../../store/terminal')).resetTerminalStore()
})
function Remove({ worktree }: { worktree: Worktree }) {
  const remove = useRemoveWorktree()
  return <><button onClick={() => remove.request(worktree)}>Remove this</button>{remove.dialog}</>
}
it('removing a worktree closes only its layouts', async () => {
  const { terminal } = await import('../../store/terminal')
  const { worktrees } = await import('../../store/worktrees')
  const a = { path: '/w/a', name: 'a', branch: 'a', head: 's', main: true }
  const b = { ...a, path: '/w/b', name: 'b', main: false }
  client.worktrees.stored = [a, b]
  await worktrees.reload()
  await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/b'))
  await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/b'))
  await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/a'))
  const close = vi.spyOn(terminal, 'closeLayout')
  render(<Remove worktree={b} />)
  fireEvent.click(screen.getByRole('button', { name: 'Remove this' }))
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(terminal.getState().tabs.map((t) => t.id)).toEqual(['term-3']))
  expect(close.mock.calls).toEqual([['tab-term-1'], ['tab-term-2']])
  expect(terminal.getState()).toMatchObject({ selected: '/w/a', activeId: 'term-3' })
})

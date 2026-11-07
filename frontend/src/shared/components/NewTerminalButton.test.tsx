import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

let client: FakeClient
beforeEach(async () => {
  client = installFakeClient()
  ;(await import('../../store/worktrees')).resetWorktreesStore()
  ;(await import('../../store/terminal')).resetTerminalStore()
})

describe('NewTerminalButton', () => {
  it("opens in its group's worktree", async () => {
    client.worktrees.stored = [{ path: '/w/a', name: 'a', branch: 'a', head: 's', main: true }, { path: '/w/b', name: 'b', branch: 'b', head: 's', main: false }]
    const { worktrees } = await import('../../store/worktrees')
    const { terminal } = await import('../../store/terminal')
    await worktrees.reload()
    act(() => terminal.selectWorktree('/w/a'))
    const { NewTerminalButton } = await import('./NewTerminalButton')
    render(<NewTerminalButton group="/w/b" />)
    fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Claude Code/ }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenLastCalledWith('claude', 80, 24, undefined, '/w/b'))
  })
})

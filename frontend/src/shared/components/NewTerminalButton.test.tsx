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
  it('stays in the worktree of the active tab', async () => {
    client.worktrees.stored = [{ path: '/w/a', name: 'a', branch: 'a', head: 's', main: false }]
    const { worktrees } = await import('../../store/worktrees')
    const { terminal } = await import('../../store/terminal')
    await worktrees.reload()
    await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/a'))
    const { NewTerminalButton } = await import('./NewTerminalButton')
    render(<NewTerminalButton />)
    fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Claude Code/ }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenLastCalledWith('claude', 80, 24, undefined, '/w/a'))
  })
})

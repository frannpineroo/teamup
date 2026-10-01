import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SnapshotDTO } from '../client/types'
import { bootWorkspace, freshClient } from '../test/boot'
import { task, user } from '../test/builders'
import type { FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function openDetail(overrides: Partial<SnapshotDTO> = {}, client?: FakeClient) {
  const booted = await bootWorkspace(
    { tasks: [task('task-12', { seq: 12, title: 'Login' })], ...overrides },
    async () => {
      const { Tasks } = await import('./Tasks')
      return <Tasks />
    },
    { client },
  )
  await act(() => booted.store.dispatch({ type: 'open-task', id: 'task-12' }))
  return booted
}

const working = (actorId: string, activity: string) => ({
  workspaceId: 'ws-1', actorId, actorKind: 'user' as const, state: 'working' as const, activity,
  currentTaskId: 'task-12', updatedAt: '2026-10-01T00:00:00Z',
})

describe('TaskDetail working', () => {
  afterEach(async () => {
    const { resetTerminalStore } = await import('../store/terminal')
    resetTerminalStore()
  })

  it('Work on this opens a tab for the task with the picked CLI', async () => {
    const { client } = await openDetail()
    fireEvent.click(await screen.findByRole('button', { name: 'Work on this' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Claude Code' }))
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenLastCalledWith('claude', 80, 24, { id: 'task-12', seq: 12 }))
  })

  it('with a live tab it focuses it instead of opening another', async () => {
    const { client } = await openDetail()
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }))
    act(() => terminal.setMode('collapsed'))
    client.terminal.open.mockClear()
    fireEvent.click(await screen.findByRole('button', { name: 'Work on this' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(client.terminal.open).not.toHaveBeenCalled()
    expect(terminal.getState().mode).toBe('open')
  })

  it('is hidden when the terminal is not supported', async () => {
    const client = await freshClient()
    client.terminal.supported.mockResolvedValue(false)
    await openDetail({}, client)
    await act(async () => {})
    expect(screen.getByLabelText('Task title')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Work on this' })).toBeNull()
  })

  it('lists who is working on this task', async () => {
    const { client } = await openDetail({ users: [user('user-1', 'Fran'), user('user-2', 'Ana'), user('user-3', 'Leo')] })
    act(() => client.handlers?.onPresence([working('user-2', 'Working on #12 with Claude Code'), working('user-3', 'Working on #12')]))
    expect(await screen.findByText('Ana is working on this with Claude Code')).toBeTruthy()
    expect(screen.getByText('Leo is working on this')).toBeTruthy()
  })

  it('hides the row when nobody works on it', async () => {
    await openDetail()
    expect(screen.queryByText(/is working on this/)).toBeNull()
  })
})

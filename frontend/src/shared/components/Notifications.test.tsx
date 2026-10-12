import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { serverOp, task, user } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const users = [user('user-1', 'Fran'), user('user-2', 'Ana')]
const now = () => new Date().toISOString()
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

/** A task created by `actorId` at `at`, as the server would deliver it. */
const created = (id: string, actorId: string, at: string, seq: number) => ({
  ...serverOp('task.create', id, { title: id, status: 'backlog' }, seq, actorId),
  at,
})

async function boot(overrides: Parameters<typeof bootWorkspace>[0] = {}) {
  return bootWorkspace({ users, ...overrides }, async () => {
    const { Notifications } = await import('./Notifications')
    return <Notifications />
  })
}

const shown = () => screen.queryAllByRole('button', { name: /^Open notification/ })

describe('Notifications', () => {
  afterEach(() => vi.useRealTimers())

  it('shows new work by teammates, with who did it', async () => {
    const ctx = await boot()
    await act(async () => ctx.client.echo([created('task-9', 'user-2', now(), 1)]))
    expect(shown()).toHaveLength(1)
    expect(screen.getByRole('status', { name: 'Notifications' }).textContent).toContain('Ana')
  })

  it('never shows my own work or old events', async () => {
    const ctx = await boot()
    await act(async () => ctx.client.echo([created('task-1', 'user-1', now(), 1)]))
    await act(async () => ctx.client.echo([created('task-2', 'user-2', minutesAgo(3), 2)]))
    expect(shown()).toHaveLength(0)
  })

  it('does not show the events already there when the project loads', async () => {
    await boot({
      events: [1, 2, 3].map((i) => ({
        id: `e${i}`,
        workspaceId: 'ws-1',
        actorId: 'user-2',
        actorKind: 'user' as const,
        verb: 'task.created',
        text: `created thing ${i}`,
        taskId: null,
        filePath: null,
        createdAt: now(),
      })),
    })
    expect(shown()).toHaveLength(0)
  })

  it('keeps at most three, newest last, and each goes away after 5 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const ctx = await boot()
    for (let i = 0; i < 4; i++) await act(async () => ctx.client.echo([created(`task-n${i}`, 'user-2', now(), i + 1)]))
    expect(shown().map((b) => b.getAttribute('aria-label'))).toEqual([
      expect.stringContaining('task-n1'),
      expect.stringContaining('task-n2'),
      expect.stringContaining('task-n3'),
    ])
    act(() => vi.advanceTimersByTime(5000))
    expect(shown()).toHaveLength(0)
  })

  it('× dismisses one; a click opens the task and closes it', async () => {
    const ctx = await boot({ tasks: [task('task-1')] })
    await act(async () => ctx.client.echo([created('task-9', 'user-2', now(), 1), created('task-10', 'user-2', now(), 2)]))
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0])
    expect(shown()).toHaveLength(1)
    fireEvent.click(shown()[0])
    expect(ctx.store.taskId).toBe('task-10')
    expect(shown()).toHaveLength(0)
  })
})

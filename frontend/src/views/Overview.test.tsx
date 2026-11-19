import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Presence } from '../domain/types'
import { bootWorkspace, freshClient } from '../test/boot'
import { task, user } from '../test/builders'
import type { FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const presence = (actorId: string, worktrees: Presence['worktrees']): Presence => ({
  workspaceId: 'ws-1',
  actorId,
  actorKind: 'user',
  state: 'active',
  activity: '',
  updatedAt: '2026-11-02T00:00:00Z',
  worktrees,
})

async function boot(prepare?: (client: FakeClient) => void) {
  const client = await freshClient()
  prepare?.(client)
  const booted = await bootWorkspace(
    { tasks: [task('task-42', { seq: 42, title: 'Login', status: 'in_progress' })], users: [user('user-1', 'Fran'), user('user-2', 'Ana')] },
    async () => {
      const { Overview } = await import('./Overview')
      return <Overview />
    },
    { client },
  )
  return { ...booted, client }
}

const section = () => within(screen.getByRole('region', { name: 'Team worktrees' }))

afterEach(async () => {
  const { resetTerminalStore } = await import('../store/terminal')
  resetTerminalStore()
})

describe('Team worktrees', () => {
  it('comes before My tasks and says when there are none', async () => {
    await boot()
    expect(section().getByText('No worktrees yet.')).toBeTruthy()
    const heads = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(heads.indexOf('Team worktrees')).toBeLessThan(heads.indexOf('My tasks'))
  })

  it('lists task or name, person, branch and status, and marks the same task', async () => {
    const { client } = await boot()
    act(() =>
      client.handlers?.onPresence([
        presence('user-1', [{ name: 'mine', branch: 'task-42-login', taskId: 'task-42', working: true }, { name: 'Docker', branch: 'try', working: false }]),
        presence('user-2', [{ name: 'hers', branch: 'task-42-login', taskId: 'task-42', working: false }]),
      ]),
    )
    const rows = section().getAllByRole('listitem').map((r) => r.textContent)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain('#42 Login')
    expect(rows[0]).toContain('Fran')
    expect(rows[0]).toContain('task-42-login')
    expect(rows[0]).toContain('Agent working')
    expect(rows[0]).toContain('Same task')
    expect(rows[1]).toContain('Docker')
    expect(rows[1]).toContain('Loose')
    expect(rows[1]).not.toContain('Same task')
    expect(rows[2]).toContain('Ana')
    expect(rows[2]).toContain('Idle')
    expect(rows[2]).toContain('Same task')
  })

  it('says Agent waiting when the agent waits for input', async () => {
    const { client } = await boot()
    act(() => client.handlers?.onPresence([presence('user-2', [{ name: 'hers', branch: 'b', taskId: 'task-42', working: true, waiting: true }])]))
    expect(section().getByRole('listitem').textContent).toContain('Agent waiting')
  })

  it("a teammate's row is read-only", async () => {
    const { client } = await boot()
    act(() => client.handlers?.onPresence([presence('user-2', [{ name: 'hers', branch: 'b', taskId: 'task-42', working: false }])]))
    expect(within(section().getByRole('listitem')).queryByRole('button')).toBeNull()
  })

  it('my row without tabs selects the worktree, reveals Desk and opens no shell', async () => {
    const { client } = await boot((c) => {
      c.worktrees.stored = [{ path: '/w/m', name: 'mine', branch: 'b', head: 's', main: false, taskId: 'task-42' }]
    })
    await vi.waitFor(() => expect(client.worktrees.list).toHaveBeenCalled())
    act(() => client.handlers?.onPresence([presence('user-1', [{ name: 'mine', branch: 'b', taskId: 'task-42', working: false }])]))
    const { terminal } = await import('../store/terminal')
    const reveal = terminal.getState().reveal
    fireEvent.click(await section().findByRole('button', { name: /Login/ }))
    expect(terminal.getState().selected).toBe('/w/m')
    expect(terminal.getState().reveal).toBe(reveal + 1)
    expect(client.terminal.open).not.toHaveBeenCalled()
    expect(terminal.getState().tabs).toHaveLength(0)
  })

  it('New worktree opens the dialog', async () => {
    await boot()
    fireEvent.click(section().getByRole('button', { name: 'New worktree' }))
    expect(await screen.findByRole('dialog', { name: 'New worktree' })).toBeTruthy()
  })
})

describe('Overview team summary', () => {
  it('places Team summary before Team worktrees and leaves existing sections in order', async () => {
    await boot((client) => {
      client.summariesResponse = {
        enabled: true,
        team: { scope: 'team', subjectId: 'ws-1', headline: 'Team activity', bullets: [], status: 'fresh', generatedAt: '2026-11-19T10:00:00Z', model: null },
        attention: [], branches: [], agents: [],
      }
    })
    await vi.waitFor(() => expect(screen.getByRole('region', { name: 'Team summary' })).toBeTruthy())
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings).toEqual(['Team summary', 'Team worktrees', 'My tasks', 'Due soon', 'In motion'])
  })
})

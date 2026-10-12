import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { agent, at, task, user } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const users = [user('user-1', 'Fran'), user('user-2', 'Ana'), user('user-3', 'Bea'), user('user-4', 'Ciro')]

async function boot(overrides: Parameters<typeof bootWorkspace>[0] = {}) {
  return bootWorkspace({ users, ...overrides }, async () => {
    const { ConnectedList } = await import('./ConnectedList')
    return <ConnectedList />
  })
}

const section = () => within(screen.getByRole('region', { name: /^Connected/ }))
const online = (actorId: string, extra: object = {}) => ({
  workspaceId: 'ws-1',
  actorId,
  actorKind: 'user' as const,
  state: 'active' as const,
  activity: 'Viewing Tasks',
  updatedAt: at,
  ...extra,
})

describe('ConnectedList', () => {
  beforeEach(() => localStorage.clear())

  it('is empty with nobody else online', async () => {
    await boot()
    expect(section().getByText('Nobody else online.')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Connected · 0' })).toBeTruthy()
  })

  it('lists other online people by name, never me, agents or offline people', async () => {
    const { client } = await boot({ agents: [agent('agent-1', 'Bot')] })
    await act(async () => {
      client.handlers!.onPresence([online('user-1'), online('user-3'), online('user-2'), { ...online('agent-1'), actorKind: 'agent' }])
    })
    const names = section().getAllByRole('button').filter((b) => b.className.includes('connected-row')).map((b) => b.textContent)
    expect(names).toEqual([expect.stringMatching(/^AnaViewing Tasks/), expect.stringMatching(/^BeaViewing Tasks/)])
    expect(screen.getByRole('region', { name: 'Connected · 2' })).toBeTruthy()
  })

  it('shows the task someone works on, else their activity, and a missing task falls back', async () => {
    const { client } = await boot({ tasks: [task('task-12', { seq: 12, title: 'Login' })] })
    await act(async () => {
      client.handlers!.onPresence([
        online('user-2', { state: 'working', activity: 'Working on #12', currentTaskId: 'task-12' }),
        online('user-3', { state: 'working', activity: 'Working on #99', currentTaskId: 'task-gone' }),
      ])
    })
    expect(section().getByRole('button', { name: /Ana/ }).textContent).toContain('#12 Login')
    expect(section().getByRole('button', { name: /Bea/ }).textContent).toContain('Working on #99')
    expect(section().getByRole('button', { name: /Bea/ }).textContent).not.toContain('undefined')
  })

  it('a row opens that person in Team', async () => {
    const booted = await boot()
    await act(async () => {
      booted.client.handlers!.onPresence([online('user-2')])
    })
    fireEvent.click(section().getByRole('button', { name: /Ana/ }))
    expect(booted.store.view).toBe('team')
    expect(booted.store.memberId).toBe('user-2')
  })
})

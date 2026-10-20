import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { at, task, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function overview() {
  const { Overview } = await import('./Overview')
  return <Overview />
}

describe('Overview with real data', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('Overview shows the header and the three empty sections, and no presence cards', async () => {
    await bootWorkspace({ users: [user('user-1'), user('user-2', 'Ana')] }, overview)
    expect(screen.getByRole('heading', { name: 'Workspace' })).toBeTruthy()
    expect(screen.getByText('0 online · 0 in motion · main')).toBeTruthy()
    expect(screen.getByText('No open tasks assigned to you.')).toBeTruthy()
    expect(screen.getByText('Nothing due this week.')).toBeTruthy()
    expect(screen.getByText('No tasks in motion.')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Online now' })).toBeNull()
    expect(screen.queryByText('Ana')).toBeNull()
  })

  it('Overview counts online people from presence', async () => {
    const { client } = await bootWorkspace({ users: [user('user-1'), user('user-2', 'Ana')] }, overview)
    await act(async () => {
      client.handlers!.onPresence([
        { workspaceId: 'ws-1', actorId: 'user-2', actorKind: 'user', state: 'active', activity: 'Reviewing', updatedAt: at },
      ])
    })
    expect(screen.getByText(/^1 online/)).toBeTruthy()
  })

  it('Overview rows open the task', async () => {
    const booted = await bootWorkspace({ tasks: [task('task-1', { status: 'in_progress', title: 'Login' })] }, overview)
    const motion = screen.getByRole('heading', { name: 'In motion' }).closest('section')!
    fireEvent.click(within(motion).getByRole('button', { name: /Login/ }))
    expect(booted.store.taskId).toBe('task-1')
  })
})

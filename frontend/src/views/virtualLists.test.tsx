import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { at, snapshotDTO, thread, user } from '../test/builders'
import { bootWorkspace } from '../test/boot'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

describe('Activity feed virtualization (7.14)', () => {
  it('renders only the rows near the viewport of a long feed', async () => {
    const events = Array.from({ length: 3000 }, (_, i) => ({
      id: `e${i}`,
      workspaceId: 'ws-1',
      actorId: 'user-1',
      actorKind: 'user' as const,
      verb: 'task.update',
      text: `did thing ${i}`,
      taskId: null,
      filePath: null,
      createdAt: at,
    }))
    const activity = async () => {
      const { Activity } = await import('./Activity')
      return (
        <div data-scroll-root>
          <Activity />
        </div>
      )
    }
    await bootWorkspace({ events }, activity)
    expect(await screen.findByText('did thing 0')).toBeTruthy()
    const rows = document.querySelectorAll('.vrow').length
    expect(rows).toBeGreaterThan(0)
    expect(rows).toBeLessThan(60)
    expect(screen.queryByText('did thing 2999')).toBeNull()
  })
})

describe('direct chat virtualization (7.14)', () => {
  it('renders only the visible messages of a long conversation', async () => {
    const messages = Array.from({ length: 2000 }, (_, i) => ({
      id: `m${i}`,
      threadId: 'chat-1',
      authorId: i % 2 ? 'user-2' : 'user-1',
      authorKind: 'user' as const,
      body: `message ${i}`,
      createdAt: `2026-01-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`,
    }))
    const team = async () => {
      const { Team } = await import('./Team')
      return (
        <div data-scroll-root>
          <Team />
        </div>
      )
    }
    await bootWorkspace(
      {
        ...snapshotDTO(),
        users: [user('user-1', 'Ana'), user('user-2', 'Beto')],
        threads: [thread('chat-1', 'chat')],
        threadParticipants: [
          { threadId: 'chat-1', actorId: 'user-1', actorKind: 'user', role: 'owner' },
          { threadId: 'chat-1', actorId: 'user-2', actorKind: 'user', role: 'owner' },
        ] as never,
        messages,
      },
      team,
      { memberId: 'user-2' },
    )
    expect(await screen.findByText('message 0')).toBeTruthy()
    const rows = document.querySelectorAll('.direct-thread .vrow').length
    expect(rows).toBeGreaterThan(0)
    expect(rows).toBeLessThan(60)
    expect(screen.queryByText('message 1999')).toBeNull()
  })

  it('shows the empty state instead of an empty list', async () => {
    const team = async () => {
      const { Team } = await import('./Team')
      return (
        <div data-scroll-root>
          <Team />
        </div>
      )
    }
    await bootWorkspace({ users: [user('user-1'), user('user-2', 'Beto')] }, team, { memberId: 'user-2' })
    expect(await screen.findByText('No messages with Beto yet.')).toBeTruthy()
  })
})

import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { agent, thread, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const GENERAL = 'thread-general-ws-1'
const general = { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const }
const users = [user('user-1', 'Ana'), user('user-2', 'Beto'), user('user-3', 'Bea')]

async function team() {
  const { Team } = await import('./Team')
  return (
    <div data-scroll-root>
      <Team />
    </div>
  )
}

describe('mentions in a conversation', () => {
  it('@ opens a filtered list of people and Enter inserts the token', async () => {
    const ctx = await bootWorkspace({ users, agents: [agent('agent-1', 'Bot')], threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    const box = screen.getByRole('textbox', { name: 'Message General' }) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'hi @be', selectionStart: 6 } })
    const list = screen.getByRole('listbox', { name: 'Mention someone' })
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['Beto', 'Bea'])
    expect(within(list).queryByText('Bot')).toBeNull()
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(box.value).toBe('hi @[Bea](user-3) ')
    expect(screen.queryByRole('listbox', { name: 'Mention someone' })).toBeNull()
  })

  it('Escape closes the list without sending', async () => {
    const ctx = await bootWorkspace({ users, threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    ctx.client.mutated = []
    const box = screen.getByRole('textbox', { name: 'Message General' })
    fireEvent.change(box, { target: { value: '@', selectionStart: 1 } })
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.queryByRole('listbox', { name: 'Mention someone' })).toBeNull()
    expect(ctx.client.mutated).toEqual([])
  })

  it('renders mentions with the current name, stronger for me, and plain for unknown ids', async () => {
    const ctx = await bootWorkspace(
      {
        users,
        threads: [general],
        messages: [{ id: 'm1', threadId: GENERAL, authorId: 'user-2', authorKind: 'user', body: 'ping @[Old Ana](user-1) and @[Gone](user-9)', createdAt: '2026-01-01T00:00:00Z' }],
      },
      team,
    )
    await act(async () => ctx.store.openChannel(GENERAL))
    const me = screen.getByText('@Ana')
    expect(me.className).toContain('mention')
    expect(me.className).toContain('me')
    expect(screen.getByText(/@Gone/).className ?? '').not.toContain('mention')
  })

  it('a one-to-one chat offers no @ list', async () => {
    await bootWorkspace({ users }, team, { memberId: 'user-2' })
    const box = screen.getByRole('textbox', { name: 'Message Beto' })
    fireEvent.change(box, { target: { value: '@', selectionStart: 1 } })
    expect(screen.queryByRole('listbox', { name: 'Mention someone' })).toBeNull()
  })

  it('an unread mention turns the badge into @', async () => {
    await bootWorkspace(
      {
        users,
        threads: [general],
        messages: [{ id: 'm1', threadId: GENERAL, authorId: 'user-2', authorKind: 'user', body: 'hey @[Ana](user-1)', createdAt: '2026-01-01T00:00:00Z' }],
      },
      team,
    )
    expect(screen.getByLabelText('1 unread, mentions you')).toBeTruthy()
  })
})

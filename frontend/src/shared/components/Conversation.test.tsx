import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { agent, serverOp, thread, user } from '../../test/builders'

import { page } from '../../test/pages'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const GENERAL = 'thread-general-ws-1'
const general = { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const }
const users = [user('user-1', 'Ana'), user('user-2', 'Beto'), user('user-3', 'Bea')]

const team = () =>
  page('team', async () => {
    const { Team } = await import('../../views/Team')
    return <Team />
  })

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
      // The list alone: opening Team would open General and read the mention.
      async () => {
        const { TeamList } = await import('./TeamList')
        return <TeamList />
      },
    )
    expect(screen.getByLabelText('1 unread, mentions you')).toBeTruthy()
  })
})

describe('typing and live messages', () => {
  afterEach(() => vi.useRealTimers())

  it('emits typing at most once every 3 s per thread', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const ctx = await bootWorkspace({ users, threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    const box = screen.getByRole('textbox', { name: 'Message General' })
    fireEvent.change(box, { target: { value: 'a' } })
    fireEvent.change(box, { target: { value: 'ab' } })
    expect(ctx.client.typingCalls).toEqual([GENERAL])
    await act(async () => vi.advanceTimersByTime(3001))
    fireEvent.change(box, { target: { value: 'abc' } })
    expect(ctx.client.typingCalls).toEqual([GENERAL, GENERAL])
  })

  it('does not emit typing in a one-to-one chat that has no thread yet', async () => {
    const ctx = await bootWorkspace({ users }, team, { memberId: 'user-2' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Message Beto' }), { target: { value: 'a' } })
    expect(ctx.client.typingCalls).toEqual([])
  })

  it('shows who is typing, never me, and hides it after 5 s or when their message arrives', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const ctx = await bootWorkspace({ users, threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    await act(async () => {
      ctx.client.handlers!.onTyping(GENERAL, 'user-1')
      ctx.client.handlers!.onTyping(GENERAL, 'user-2')
    })
    expect(screen.getByText('Beto is typing…')).toBeTruthy()
    await act(async () => vi.advanceTimersByTime(5001))
    expect(screen.queryByText('Beto is typing…')).toBeNull()

    await act(async () => ctx.client.handlers!.onTyping(GENERAL, 'user-2'))
    await act(async () => ctx.client.handlers!.onOps([serverOp('message.create', 'm9', { threadId: GENERAL, body: 'done' }, 9, 'user-2')]))
    expect(screen.queryByText('Beto is typing…')).toBeNull()
  })
})

describe('message groups', () => {
  it('shows name and time once per run of one author within 5 minutes', async () => {
    const msg = (id: string, authorId: string, createdAt: string) => ({ id, threadId: GENERAL, authorId, authorKind: 'user' as const, body: id, createdAt })
    const ctx = await bootWorkspace(
      {
        users,
        threads: [general],
        messages: [
          msg('m1', 'user-2', '2026-01-01T10:00:00Z'),
          msg('m2', 'user-2', '2026-01-01T10:01:00Z'),
          msg('m3', 'user-2', '2026-01-01T10:04:00Z'),
          msg('m4', 'user-3', '2026-01-01T10:04:30Z'),
          msg('m5', 'user-2', '2026-01-01T10:05:00Z'),
        ],
      },
      team,
    )
    await act(async () => ctx.store.openChannel(GENERAL))
    const names = [...document.querySelectorAll('.chat-msg b')].map((b) => b.textContent)
    expect(names).toEqual(['Beto', 'Bea', 'Beto'])
    expect(document.querySelectorAll('.chat-msg time')).toHaveLength(3)
    expect(screen.getByText('m2')).toBeTruthy()
  })
})


describe('new messages while scrolled up', () => {
  it('the jump button sits in the sticky footer with the composer, not under it', async () => {
    const ctx = await bootWorkspace({ users, threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    const root = document.querySelector<HTMLElement>('[data-scroll-root]')!
    Object.defineProperty(root, 'scrollHeight', { configurable: true, value: 2000 })
    Object.defineProperty(root, 'clientHeight', { configurable: true, value: 400 })
    root.scrollTop = 0
    fireEvent.scroll(root)
    await act(async () => ctx.client.handlers!.onOps([serverOp('message.create', 'm9', { threadId: GENERAL, body: 'new one' }, 9, 'user-2')]))
    const jump = screen.getByRole('button', { name: 'New messages ↓' })
    const foot = jump.closest('.chat-foot')
    expect(foot).not.toBeNull()
    expect(foot!.querySelector('form.composer')).not.toBeNull()
  })
})

import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SnapshotDTO } from '../client/types'
import { bootWorkspace } from '../test/boot'
import { agent, at, thread, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

/** A private chat between user-1 (owner) and the given people, with its messages. */
function directChat(id: string, others: string[], messages: { id: string; authorId: string; body: string }[] = []): Partial<SnapshotDTO> {
  return {
    threads: [thread(id, 'chat')],
    threadParticipants: [
      { threadId: id, actorId: 'user-1', actorKind: 'user', role: 'owner' },
      ...others.map((actorId) => ({ threadId: id, actorId, actorKind: 'user' as const, role: 'watcher' as const })),
    ],
    messages: messages.map((m) => ({ ...m, threadId: id, authorKind: 'user' as const, createdAt: at, editedAt: null })),
  }
}

const people = [user('user-1'), user('user-2', 'Ana'), user('user-3', 'Bea')]

async function teamView() {
  const { Team } = await import('../views/Team')
  return <Team />
}

describe('chat between teammates, inside Team', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('booting a workspace with no chats creates no thread', async () => {
    const { client } = await bootWorkspace()
    expect(client.mutated.flat().filter((o) => o.op === 'thread.create')).toEqual([])
  })

  it('the first message to a teammate creates a private chat with them and the message in one mutation', async () => {
    const { store, client } = await bootWorkspace({ users: people })
    await act(() => store.dispatch({ type: 'send-direct', memberId: 'user-2', body: '  hi  ' }))
    const batch = client.mutated.at(-1)!
    expect(batch.map((o) => o.op)).toEqual(['thread.create', 'message.create'])
    const [create, message] = batch
    expect(create.payload).toEqual({ kind: 'chat', visibility: 'private', participantIds: ['user-2'] })
    expect(message.payload).toMatchObject({ threadId: create.entityId, body: 'hi' })
  })

  it('later messages reuse the existing one-to-one chat', async () => {
    const { store, client } = await bootWorkspace({ users: people, ...directChat('chat-1', ['user-2']) })
    await act(() => store.dispatch({ type: 'send-direct', memberId: 'user-2', body: 'again' }))
    const batch = client.mutated.at(-1)!
    expect(batch.map((o) => [o.op, o.payload])).toEqual([['message.create', { threadId: 'chat-1', body: 'again' }]])
  })

  it('a group chat is not the one-to-one conversation', async () => {
    const { store, client } = await bootWorkspace({ users: people, ...directChat('group-1', ['user-2', 'user-3']) })
    await act(() => store.dispatch({ type: 'send-direct', memberId: 'user-2', body: 'hi' }))
    expect(client.mutated.at(-1)!.map((o) => o.op)).toEqual(['thread.create', 'message.create'])
  })

  it('messages sent before the new chat is echoed back reuse the pending thread', async () => {
    const { store, client } = await bootWorkspace({ users: people })
    await act(() => store.dispatch({ type: 'send-direct', memberId: 'user-2', body: 'one' }))
    await act(() => store.dispatch({ type: 'send-direct', memberId: 'user-2', body: 'two' }))
    const sent = client.mutated.flat()
    const creates = sent.filter((o) => o.op === 'thread.create')
    expect(creates).toHaveLength(1)
    expect(sent.filter((o) => o.op === 'message.create').map((o) => (o.payload as { threadId: string }).threadId)).toEqual([
      creates[0].entityId,
      creates[0].entityId,
    ])
  })

  it('Team shows messages from every one-to-one chat with the teammate, in time order', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    const first = directChat('chat-1', ['user-2'], [{ id: 'msg-1', authorId: 'user-1', body: 'from the first chat' }])
    const second = directChat('chat-2', ['user-2'], [{ id: 'msg-2', authorId: 'user-2', body: 'from the second chat' }])
    await bootWorkspace(
      {
        users: people,
        threads: [...first.threads!, ...second.threads!],
        threadParticipants: [...first.threadParticipants!, ...second.threadParticipants!],
        messages: [
          { ...first.messages![0], createdAt: '2026-01-01T00:00:01Z' },
          { ...second.messages![0], createdAt: '2026-01-01T00:00:02Z' },
        ],
      },
      teamView,
      { memberId: 'user-2' },
    )
    const bodies = screen.getAllByText(/from the (first|second) chat/).map((el) => el.textContent)
    expect(bodies).toEqual(['from the first chat', 'from the second chat'])
  })

  it('a blank message sends nothing', async () => {
    const { store, client } = await bootWorkspace({ users: people })
    const before = client.mutated.length
    await act(() => store.dispatch({ type: 'send-direct', memberId: 'user-2', body: '   ' }))
    expect(client.mutated.length).toBe(before)
  })

  it('edit-message sends message.update with the trimmed body and ignores blanks', async () => {
    const { store, client } = await bootWorkspace()
    await act(() => store.dispatch({ type: 'edit-message', messageId: 'msg-1', body: '  new  ' }))
    await act(() => store.dispatch({ type: 'edit-message', messageId: 'msg-1', body: '  ' }))
    expect(client.mutated.flat().filter((o) => o.op === 'message.update').map((o) => [o.entityId, o.payload])).toEqual([['msg-1', { body: 'new' }]])
  })

  it('Team shows the conversation with the selected teammate, with Edit only on your own messages', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    const { client } = await bootWorkspace(
      {
        users: people,
        ...directChat('chat-1', ['user-2'], [
          { id: 'msg-1', authorId: 'user-2', body: 'from Ana' },
          { id: 'msg-2', authorId: 'user-1', body: 'mine' },
        ]),
      },
      teamView,
      { memberId: 'user-2' },
    )
    expect(screen.getByText('from Ana')).toBeTruthy()
    expect(screen.getByText('mine')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByDisplayValue('mine'), { target: { value: 'mine, edited' } })
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Save' })))
    expect(client.mutated.at(-1)!.map((o) => [o.op, o.entityId, o.payload])).toEqual([['message.update', 'msg-2', { body: 'mine, edited' }]])

    fireEvent.change(screen.getByPlaceholderText('Message Ana'), { target: { value: 'hello' } })
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    expect(client.mutated.at(-1)!.map((o) => [o.op, o.payload])).toEqual([['message.create', { threadId: 'chat-1', body: 'hello' }]])
  })

  it('Team shows no conversation for yourself or for an agent', async () => {
    await bootWorkspace({ users: people, agents: [agent('agent-1')] }, teamView, { memberId: 'user-1' })
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
    const { unmount } = await bootWorkspace({ users: people, agents: [agent('agent-1')] }, teamView, { memberId: 'agent-1' })
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
    unmount()
  })

  it('the right column is empty and the sidebar has no Chat view', async () => {
    await bootWorkspace({ users: people }, async () => {
      const { ContextPanel } = await import('../shared/components/ContextPanel')
      const { Sidebar } = await import('../shared/components/Sidebar')
      return (
        <>
          <Sidebar onCollapse={() => {}} />
          <ContextPanel />
        </>
      )
    })
    expect(document.querySelector('aside.panel')).toBeTruthy()
    expect(document.querySelector('aside.panel')!.childElementCount).toBe(0)
    expect(screen.queryByRole('button', { name: 'Ask agent' })).toBeNull()
    expect(screen.queryByText('New Chat')).toBeNull()
  })
})

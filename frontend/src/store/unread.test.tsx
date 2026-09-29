import { act, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { thread, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const GENERAL = 'thread-general-ws-1'
const general = { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const }
const msg = (id: string, authorId: string, createdAt: string) => ({ id, threadId: GENERAL, authorId, authorKind: 'user' as const, body: 'hi', createdAt })
const snapshot = {
  users: [user('user-1'), user('user-2', 'Beto')],
  threads: [general],
  messages: [msg('m1', 'user-2', '2026-01-01T00:00:01Z'), msg('m2', 'user-2', '2026-01-01T00:00:02Z')],
}

async function app() {
  const { default: App } = await import('../App')
  return <App />
}

describe('unread', () => {
  afterEach(() => vi.restoreAllMocks())

  it('badges General and Team in the sidebar', async () => {
    await bootWorkspace(snapshot, app)
    const sidebar = document.querySelector<HTMLElement>('.sidebar')!
    expect(within(sidebar).getByLabelText('2 unread')).toBeTruthy()
  })

  it('opening the conversation with focus sends thread.read with the last message time, once', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const ctx = await bootWorkspace(snapshot, app)
    ctx.client.mutated = []
    await act(async () => ctx.store.openChannel(GENERAL))
    const reads = ctx.client.mutated.flat().filter((o) => o.op === 'thread.read')
    expect(reads).toHaveLength(1)
    expect(reads[0]).toMatchObject({ entityId: GENERAL, payload: { lastReadAt: '2026-01-01T00:00:02Z' } })
    await act(async () => ctx.client.echo(reads))
    await act(async () => ctx.store.openChannel(GENERAL))
    expect(ctx.client.mutated.flat().filter((o) => o.op === 'thread.read')).toHaveLength(1)
    expect(screen.queryByLabelText('2 unread')).toBeNull()
  })

  it('does not mark as read while the window is in the background, and does on focus', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const ctx = await bootWorkspace(snapshot, app)
    ctx.client.mutated = []
    await act(async () => ctx.store.openChannel(GENERAL))
    expect(ctx.client.mutated.flat().filter((o) => o.op === 'thread.read')).toHaveLength(0)
    focus.mockReturnValue(true)
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(ctx.client.mutated.flat().filter((o) => o.op === 'thread.read')).toHaveLength(1)
  })
})

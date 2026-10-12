import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { thread, user } from '../../test/builders'

import { page } from '../../test/pages'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const GENERAL = 'thread-general-ws-1'
const general = { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const }

const team = () =>
  page('team', async () => {
    const { Team } = await import('../../views/Team')
    return <Team />
  })

describe('Channels in Team', () => {
  it('lists General above People and opens it', async () => {
    const ctx = await bootWorkspace({ users: [user('user-1', 'Ana'), user('user-2', 'Beto')], threads: [general] }, team)
    const list = await screen.findByRole('navigation', { name: 'Conversations' })
    const headings = within(list).getAllByRole('heading').map((h) => h.textContent)
    expect(headings[0]).toMatch(/^Groups/)
    expect(headings[1]).toMatch(/^People/)
    fireEvent.click(within(list).getByRole('button', { name: /General/ }))
    expect(ctx.store.channelId).toBe(GENERAL)
    expect(screen.getByRole('heading', { level: 1, name: 'General' })).toBeTruthy()
    expect(screen.getByText('2 people')).toBeTruthy()
  })

  it('sends a message to General with the thread id', async () => {
    const ctx = await bootWorkspace({ threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    ctx.client.mutated = []
    const box = screen.getByRole('textbox', { name: 'Message General' })
    fireEvent.change(box, { target: { value: '  hello team  ' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(ctx.client.mutated.at(-1)![0]).toMatchObject({ op: 'message.create', payload: { threadId: GENERAL, body: 'hello team' } })
  })

  it('opening a person clears the channel and back', async () => {
    const ctx = await bootWorkspace({ users: [user('user-1'), user('user-2', 'Beto')], threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    await act(async () => ctx.store.openMember('user-2'))
    expect(ctx.store.channelId).toBeNull()
    expect(ctx.store.memberId).toBe('user-2')
    await act(async () => ctx.store.openChannel(GENERAL))
    expect(ctx.store.memberId).toBeNull()
    expect(ctx.store.focus).toEqual({ type: 'channel', id: GENERAL })
  })

  it('shows no Channels section items when the workspace has no General', async () => {
    await bootWorkspace({}, team)
    expect(screen.queryByRole('button', { name: /General/ })).toBeNull()
  })

  it('Team with nothing picked opens General', async () => {
    const ctx = await bootWorkspace({ users: [user('user-1'), user('user-2', 'Beto')], threads: [general] }, team)
    await act(async () => ctx.store.openView('team'))
    expect(ctx.store.channelId).toBe(GENERAL)
    expect(ctx.store.memberId).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'General' })).toBeTruthy()
  })
})

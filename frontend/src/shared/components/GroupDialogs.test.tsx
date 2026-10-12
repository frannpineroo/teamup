import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { agent, thread, user } from '../../test/builders'

import { page } from '../../test/pages'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const GENERAL = 'thread-general-ws-1'
const people = [user('user-1', 'Ana'), user('user-2', 'Beto'), user('user-3', 'Caro')]
const group = (owner = 'user-1') => ({
  threads: [
    { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const },
    { ...thread('group-1', 'chat', owner), title: 'Design' },
  ],
  threadParticipants: [
    { threadId: 'group-1', actorId: owner, actorKind: 'user' as const, role: 'owner' as const },
    { threadId: 'group-1', actorId: owner === 'user-1' ? 'user-2' : 'user-1', actorKind: 'user' as const, role: 'watcher' as const },
  ],
})

const teamAndOverlays = () =>
  page('team', async () => {
    const [{ Team }, { Overlays }] = await Promise.all([import('../../views/Team'), import('./Overlays')])
    return (
      <>
        <Team />
        <Overlays />
      </>
    )
  })

describe('New group', () => {
  it('creates a titled private chat with the chosen people in one op and opens it', async () => {
    const ctx = await bootWorkspace({ users: people, agents: [agent('agent-1', 'Bot')] }, teamAndOverlays)
    fireEvent.click(await screen.findByRole('button', { name: 'New group' }))
    const dialog = screen.getByRole('dialog', { name: 'New group' })
    expect(within(dialog).queryByText('Bot')).toBeNull()
    expect(within(dialog).queryByRole('checkbox', { name: 'Ana' })).toBeNull()
    const create = within(dialog).getByRole('button', { name: 'Create group' })
    expect(create).toHaveProperty('disabled', true)
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Group name' }), { target: { value: '  Design  ' } })
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Beto' }))
    ctx.client.mutated = []
    fireEvent.click(create)
    const [op] = ctx.client.mutated.at(-1)!
    expect(op).toMatchObject({ op: 'thread.create', payload: { kind: 'chat', title: 'Design', visibility: 'private', participantIds: ['user-2'] } })
    expect(ctx.store.channelId).toBe(op.entityId)
  })

  it('does not create a group with a blank name', async () => {
    await bootWorkspace({ users: people }, teamAndOverlays)
    fireEvent.click(await screen.findByRole('button', { name: 'New group' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Group name' }), { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: 'Create group' })).toHaveProperty('disabled', true)
  })
})

describe('Group members', () => {
  it('the owner can add, remove others, rename and leave', async () => {
    const ctx = await bootWorkspace({ users: people, ...group('user-1') }, teamAndOverlays)
    await act(async () => ctx.store.openChannel('group-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Members' }))
    const dialog = screen.getByRole('dialog', { name: 'Members of Design' })
    ctx.client.mutated = []
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Beto' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Caro' }))
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Group name' }), { target: { value: 'Design team' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename' }))
    expect(ctx.client.mutated.flat().map((o) => [o.op, o.payload])).toEqual([
      ['thread.participant.remove', { actorId: 'user-2' }],
      ['thread.participant.add', { actorId: 'user-3', actorKind: 'user' }],
      ['thread.update', { title: 'Design team' }],
    ])
  })

  it('a watcher cannot remove others but can leave, which goes back to General', async () => {
    const ctx = await bootWorkspace({ users: people, ...group('user-2') }, teamAndOverlays)
    await act(async () => ctx.store.openChannel('group-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Members' }))
    const dialog = screen.getByRole('dialog', { name: 'Members of Design' })
    expect(within(dialog).queryByRole('button', { name: /^Remove / })).toBeNull()
    ctx.client.mutated = []
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave group' }))
    expect(ctx.client.mutated.at(-1)![0]).toMatchObject({ op: 'thread.participant.remove', payload: { actorId: 'user-1' } })
    expect(ctx.store.channelId).toBe(GENERAL)
  })

  it('General has no Members button', async () => {
    const ctx = await bootWorkspace({ users: people, ...group() }, teamAndOverlays)
    await act(async () => ctx.store.openChannel(GENERAL))
    expect(screen.queryByRole('button', { name: 'Members' })).toBeNull()
  })
})

describe('Group ownership', () => {
  it('the owner transfers the group and deletes it', async () => {
    const ctx = await bootWorkspace({ users: people, ...group('user-1') }, teamAndOverlays)
    await act(async () => ctx.store.openChannel('group-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Members' }))
    const dialog = screen.getByRole('dialog', { name: 'Members of Design' })
    ctx.client.mutated = []
    fireEvent.change(within(dialog).getByLabelText('New owner'), { target: { value: 'user-2' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Transfer' }))
    expect(ctx.client.mutated.flat().map((o) => [o.op, o.payload])).toEqual([['thread.transfer', { actorId: 'user-2' }]])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group…' }))
    expect(within(dialog).getByText('Delete Design and its messages?')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group' }))
    expect(ctx.client.mutated.flat().at(-1)).toMatchObject({ op: 'thread.delete', entityId: 'group-1' })
    expect(ctx.store.channelId).toBe(GENERAL)
  })

  it('a watcher sees neither transfer nor delete', async () => {
    const ctx = await bootWorkspace({ users: people, ...group('user-2') }, teamAndOverlays)
    await act(async () => ctx.store.openChannel('group-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Members' }))
    const dialog = screen.getByRole('dialog', { name: 'Members of Design' })
    expect(within(dialog).queryByLabelText('New owner')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Delete group…' })).toBeNull()
  })
})

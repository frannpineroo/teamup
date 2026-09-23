import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { agent } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function team() {
  const { Team } = await import('./Team')
  return <Team />
}

describe('Team', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('owners see the create-agent and invite forms', async () => {
    await bootWorkspace({}, team, { role: 'owner' })
    expect(screen.getByRole('button', { name: 'Create agent' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create invitation' })).toBeTruthy()
  })

  it('members see neither form', async () => {
    await bootWorkspace({}, team, { role: 'member' })
    expect(screen.queryByRole('button', { name: 'Create agent' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Create invitation' })).toBeNull()
  })

  it('creating an agent calls the client with the org id and the form values', async () => {
    const { client } = await bootWorkspace({}, team, { role: 'owner' })
    const create = vi.spyOn(client, 'createAgent')
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: ' Reviewer ' } })
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'Claude' } })
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'Opus' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create agent' }))
    await waitFor(() => expect(create).toHaveBeenCalledWith('org-1', { name: 'Reviewer', provider: 'Claude', model: 'Opus' }))
  })

  it('creating an invitation shows the token once', async () => {
    const { client } = await bootWorkspace({}, team, { role: 'owner' })
    const invite = vi.spyOn(client, 'createInvitation')
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }))
    await waitFor(() => expect(invite).toHaveBeenCalledWith('org-1', 'a@example.test', 'member'))
    expect(await screen.findByText('token-1')).toBeTruthy()
    expect(screen.getByText('Share this token; it is shown only once.')).toBeTruthy()
  })

  it('agents show no pause, stop or resume controls', async () => {
    await bootWorkspace({ agents: [agent('agent-1')] }, team, { role: 'owner', memberId: 'agent-1' })
    expect(screen.queryByRole('button', { name: /pause|stop|resume/i })).toBeNull()
    expect(screen.getByText('Agent runs arrive in phase 6.')).toBeTruthy()
  })
})

import { describe, it, expect } from 'vitest'
import { MockClient } from './client'

describe('MockClient', () => {
  const client = new MockClient()

  it('returns current user', async () => {
    const user = await client.getCurrentUser()
    expect(user).toEqual({
      id: 'francisco',
      email: 'francisco@example.com',
      name: 'Francisco',
      avatarUrl: undefined,
    })
  })

  it('lists workspaces', async () => {
    const workspaces = await client.listWorkspaces()
    expect(workspaces).toHaveLength(1)
    expect(workspaces[0].id).toBe('fintech-payments')
  })

  it('gets workspace by id', async () => {
    const result = await client.getWorkspace('fintech-payments')
    expect(result.workspace.id).toBe('fintech-payments')
    expect(result.seq).toBe(0)
  })

  it('throws on unknown workspace', async () => {
    await expect(client.getWorkspace('unknown')).rejects.toThrow('Workspace not found')
  })

  it('applies ops and returns results', async () => {
    const result = await client.applyOps('fintech-payments', [
      {
        type: 'createTask',
        data: { title: 'New task' },
        clientId: 'client-123',
      },
    ])
    
    expect(result.results).toHaveLength(1)
    expect(result.results[0].clientId).toBe('client-123')
    expect(result.results[0].seq).toBeGreaterThan(0)
  })
})

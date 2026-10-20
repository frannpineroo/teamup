import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../../test/boot'
import { ApiError } from '../../client/types'
import type { FakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

async function boot(prepare?: (c: FakeClient) => void) {
  const client = await freshClient()
  prepare?.(client)
  return bootWorkspace(
    {},
    async () => {
      const { RecentBranches } = await import('./RecentBranches')
      return <RecentBranches />
    },
    { client },
  )
}

const section = () => within(screen.getByRole('region', { name: 'Recent branches' }))

describe('RecentBranches', () => {
  beforeEach(() => localStorage.clear())

  it('lists the newest branches in order with author and marks the current one', async () => {
    const { client } = await boot()
    await waitFor(() => expect(screen.getByRole('region', { name: 'Recent branches' })).toBeTruthy())
    expect(client.git.recentBranches).toHaveBeenCalledWith(5)
    const rows = section().getAllByRole('button', { name: /feature-login|main/ })
    expect(rows.map((r) => r.querySelector('.branch-name')?.textContent)).toEqual(['feature-login', 'main'])
    expect(rows[0].textContent).not.toContain('Ana')
    expect(rows[0].getAttribute('title')).toContain('Ana')
    expect(rows[1].querySelector('.branch-current svg')).toBeTruthy()
    expect(rows[1].getAttribute('aria-current')).toBe('true')
  })

  it('checks out another branch; the current one does nothing', async () => {
    const { client } = await boot()
    const row = await screen.findByRole('button', { name: /feature-login/ })
    fireEvent.click(section().getByRole('button', { name: /main/ }))
    expect(client.git.checkout).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(row))
    expect(client.git.checkout).toHaveBeenCalledWith('feature-login')
  })

  it('a refused checkout shows the git error under the section and keeps the list', async () => {
    const { client } = await boot((c) => {
      c.git.checkout.mockRejectedValueOnce(new ApiError('git_failed', 'error: Your local changes would be overwritten by checkout'))
    })
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: /feature-login/ })))
    const alert = await section().findByRole('alert')
    expect(alert.textContent).toContain('Your local changes would be overwritten')
    expect(section().getAllByRole('button', { name: /feature-login|main/ })).toHaveLength(2)
    expect(client.git.checkout).toHaveBeenCalledTimes(1)
  })

  it('is hidden without a linked folder', async () => {
    const { client } = await boot((c) => c.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' }))
    await act(async () => {})
    expect(screen.queryByRole('region', { name: 'Recent branches' })).toBeNull()
    expect(client.git.recentBranches).not.toHaveBeenCalled()
  })

  it('is hidden when recentBranches fails', async () => {
    const { client } = await boot((c) => c.git.recentBranches.mockRejectedValue(new Error('boom')))
    await waitFor(() => expect(client.git.recentBranches).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByRole('region', { name: 'Recent branches' })).toBeNull()
  })
})


it('keeps a long branch name in one truncatable row', async () => {
  const name = 'x'.repeat(60)
  await boot(client => client.git.recentBranches.mockResolvedValue([{ name, current: true, remote: false, author: 'Ana', committedAt: '2026-10-20T12:00:00Z' }]))
  const row = await screen.findByRole('button', { name: new RegExp(name) })
  expect(row.classList.contains('row')).toBe(true)
  expect(row.querySelector('.branch-name')?.textContent).toBe(name)
  expect(row.getAttribute('title')).toContain('Ana')
})

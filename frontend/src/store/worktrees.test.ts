import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const primary = { path: '/repo', name: 'main', branch: 'main', head: 's', main: true }

let client: FakeClient
beforeEach(async () => {
  client = installFakeClient()
  ;(await import('./worktrees')).resetWorktreesStore()
  ;(await import('./terminal')).resetTerminalStore()
})

describe('worktrees store', () => {
  it('a failed read keeps what it knew: it does not mean there is no clone', async () => {
    const { worktrees } = await import('./worktrees')
    client.worktrees.stored = [primary]
    await worktrees.reload()
    client.worktrees.list.mockRejectedValueOnce(new Error('timed out'))
    await worktrees.reload()
    expect(worktrees.getState()).toEqual([primary])
  })

  it('currentWorktree is the selected worktree, including with no tabs', async () => {
    const { worktrees, currentWorktree } = await import('./worktrees')
    const { terminal } = await import('./terminal')
    client.worktrees.stored = [primary, { ...primary, path: '/w/a', main: false }]
    await worktrees.reload()
    expect(currentWorktree()).toBe('/repo')
    terminal.selectWorktree('/w/a')
    expect(currentWorktree()).toBe('/w/a')
    client.worktrees.stored = [primary]
    await worktrees.reload()
    expect(currentWorktree()).toBe('/repo')
  })
})

it('reset does not touch the terminal views', async () => {
  const { worktrees, resetWorktreesStore } = await import('./worktrees')
  const { terminal } = await import('./terminal')
  terminal.setProject('P1')
  client.worktrees.stored = [primary]
  await worktrees.reload()
  const before = terminal.getState()
  resetWorktreesStore()
  expect(terminal.getState()).toBe(before)
  expect(worktrees.getState()).toEqual([])
})

it('a reload that resolves after switching project does not change the current view or list', async () => {
  const { worktrees } = await import('./worktrees')
  const { terminal } = await import('./terminal')
  terminal.setProject('P1')
  let resolve!: (list: typeof primary[]) => void
  client.worktrees.list.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
  const pending = worktrees.reload()
  terminal.setProject('P2')
  const p2 = { ...primary, path: '/p2' }
  client.worktrees.stored = [p2]
  await worktrees.reload()
  resolve([primary])
  await pending
  expect(worktrees.getState()).toEqual([p2])
  expect(terminal.getState().views.P2.selected).toBe('/p2')
  expect(terminal.getState().views.P1.known).toEqual(['/repo'])
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

let client: FakeClient
let mod: typeof import('./terminal')

beforeEach(async () => {
  client = installFakeClient()
  localStorage.clear()
  mod = await import('./terminal')
  mod.resetTerminalStore()
})

afterEach(() => vi.restoreAllMocks())

describe('terminal store', () => {
  it('starts with no tabs', () => {
    expect(mod.terminal.getState()).toEqual({ tabs: [], activeId: null, reveal: 0, error: null, waiting: [], deskVisible: false })
  })

  it('opens a tab, makes it active and reveals it', async () => {
    const before = mod.terminal.getState().reveal
    await mod.terminal.openTab('claude', 100, 30)
    expect(client.terminal.open).toHaveBeenCalledWith('claude', 100, 30, undefined)
    const s = mod.terminal.getState()
    expect(s.tabs[0]).toMatchObject({ cli: 'claude', title: 'Claude Code' })
    expect(s.activeId).toBe(s.tabs[0].id)
    expect(s.reveal).toBe(before + 1)
  })

  it('names a task tab after the task', async () => {
    await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }, 'Fix login')
    expect(mod.terminal.getState().tabs.at(-1)).toMatchObject({ taskId: 'task-12', name: 'Fix login' })
  })

  it('renames, ignoring blank names', async () => {
    await mod.terminal.openTab('')
    const id = mod.terminal.getState().tabs[0].id
    mod.terminal.rename(id, '  api server ')
    expect(mod.terminal.getState().tabs[0].name).toBe('api server')
    mod.terminal.rename(id, '   ')
    expect(mod.terminal.getState().tabs[0].name).toBe('api server')
  })

  it('drops a tab whose program exited and activates the previous one', async () => {
    await mod.terminal.openTab('')
    await mod.terminal.openTab('claude')
    const [first, second] = mod.terminal.getState().tabs
    mod.terminal.exited(second.id)
    expect(mod.terminal.getState().tabs.map((t) => t.id)).toEqual([first.id])
    expect(mod.terminal.getState().activeId).toBe(first.id)
    mod.terminal.exited(first.id)
    expect(mod.terminal.getState()).toMatchObject({ tabs: [], activeId: null })
  })

  it('closing a tab that is not active keeps the active one', async () => {
    await mod.terminal.openTab('')
    await mod.terminal.openTab('')
    const [first, second] = mod.terminal.getState().tabs
    await mod.terminal.closeTab(first.id)
    expect(mod.terminal.getState().activeId).toBe(second.id)
    expect(client.terminal.close).toHaveBeenCalledWith(first.id)
  })

  it('focusTask selects the task tab and reveals it', async () => {
    await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }, 'Fix login')
    await mod.terminal.openTab('')
    const reveal = mod.terminal.getState().reveal
    expect(mod.terminal.focusTask('task-12')).toBe(true)
    expect(mod.terminal.getState().activeId).toBe(mod.terminal.getState().tabs[0].id)
    expect(mod.terminal.getState().reveal).toBe(reveal + 1)
    expect(mod.terminal.focusTask('task-99')).toBe(false)
  })

  it('reveals the error when opening fails, and retry keeps the task and name', async () => {
    client.terminal.open.mockRejectedValueOnce(new Error('nope'))
    const reveal = mod.terminal.getState().reveal
    await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }, 'Fix login')
    expect(mod.terminal.getState().error).toMatchObject({ message: 'nope', name: 'Fix login' })
    expect(mod.terminal.getState().reveal).toBe(reveal + 1)
    await mod.terminal.retry()
    expect(client.terminal.open).toHaveBeenLastCalledWith('claude', 80, 24, { id: 'task-12', seq: 12 })
    expect(mod.terminal.getState().tabs.at(-1)?.name).toBe('Fix login')
  })

  it('liveTabCount counts every open tab', async () => {
    await mod.terminal.openTab('')
    await mod.terminal.openTab('')
    expect(mod.liveTabCount(mod.terminal.getState())).toBe(2)
  })
})

describe('leaving a project', () => {
  it('closeAll closes every tab', async () => {
    await mod.terminal.openTab('')
    await mod.terminal.openTab('')
    await mod.terminal.closeAll()
    expect(mod.terminal.getState().tabs).toEqual([])
    expect(mod.terminal.getState().activeId).toBeNull()
    expect(client.terminal.close).toHaveBeenCalledTimes(2)
  })

  it('activeWorktree is the active tab\'s, and empty with none', async () => {
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('')
    await mod.terminal.openTab('', 80, 24, undefined, undefined, '/w/a')
    await mod.terminal.openTab('')
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('')
    mod.terminal.select('term-1')
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('/w/a')
  })
})


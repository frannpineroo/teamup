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
    expect(mod.terminal.getState()).toEqual({ tabs: [], layouts: [], known: [], selected: '', activeBy: {}, activeId: null, reveal: 0, error: null, waiting: [], deskVisible: false })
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
    await mod.terminal.closeSession(first.id)
    expect(mod.terminal.getState().activeId).toBe(second.id)
    expect(client.terminal.close).toHaveBeenCalledWith(first.id)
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

  it("activeWorktree is the selected worktree, '' for Other terminals and Home", async () => {
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('')
    mod.terminal.setWorktrees([{ path: '/w/a', main: true }, { path: '/w/b', main: false }])
    mod.terminal.selectWorktree('/w/b')
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('/w/b')
    await mod.terminal.openTab('', 80, 24, undefined, undefined, '/gone')
    expect(mod.terminal.getState().selected).toBe(mod.OTHER_TERMINALS)
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('')
  })
})

const list = [{ path: '/w/a', main: true }, { path: '/w/b', main: false }]
const open = (path: string) => mod.terminal.openTab('', 80, 24, undefined, undefined, path)

describe('worktree groups', () => {
  it('each worktree keeps its own tabs and active tab', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/a')
    await open('/w/b')
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/a').map((l) => l.id)).toEqual(['tab-term-1', 'tab-term-2'])
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/b').map((l) => l.id)).toEqual(['tab-term-3'])
    mod.terminal.selectWorktree('/w/a')
    expect(mod.terminal.getState().activeId).toBe('term-2')
    expect(mod.visiblePanes(mod.terminal.getState())).toEqual(['term-2'])
    mod.terminal.selectTab('tab-term-1')
    expect(mod.terminal.getState().activeId).toBe('term-1')
    mod.terminal.selectTab('tab-term-3')
    expect(mod.terminal.getState().selected).toBe('/w/a')
    expect(mod.terminal.getState().activeId).toBe('term-1')
  })

  it('opening in another worktree switches to it', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    expect(mod.terminal.getState().selected).toBe('/w/b')
    expect(mod.activeLayout(mod.terminal.getState())?.worktree).toBe('/w/b')
  })

  it('closing the last tab of a background worktree keeps the selection', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    const reveal = mod.terminal.getState().reveal
    mod.terminal.exited('term-1')
    expect(mod.terminal.getState()).toMatchObject({ selected: '/w/b', activeId: 'term-2', reveal })
    expect(mod.terminal.getState().activeBy['/w/a']).toBeUndefined()
  })

  it("a removed worktree's tabs go to Other terminals", async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    mod.terminal.setWorktrees([list[0]])
    expect(mod.groupOf(mod.terminal.getState(), '/w/b')).toBe(mod.OTHER_TERMINALS)
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/a').map((l) => l.id)).toEqual(['tab-term-1'])
    expect(mod.groupLayouts(mod.terminal.getState(), mod.OTHER_TERMINALS).map((l) => l.id)).toEqual(['tab-term-2'])
    expect(mod.terminal.getState().selected).toBe('/w/a')
    mod.terminal.select('term-2')
    mod.terminal.setWorktrees([list[0]])
    expect(mod.terminal.getState().selected).toBe(mod.OTHER_TERMINALS)
    await mod.terminal.closeLayout('tab-term-2')
    expect(mod.terminal.getState().tabs.map((t) => t.id)).toEqual(['term-1'])
    expect(mod.terminal.getState().selected).toBe('/w/a')
  })

  it('select(sessionId) jumps to its worktree', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    mod.terminal.select('term-1')
    expect(mod.terminal.getState()).toMatchObject({ selected: '/w/a', activeId: 'term-1' })
  })

  it('with no worktrees everything is one group', async () => {
    await open('/w/a')
    await open('/w/b')
    expect(mod.groupLayouts(mod.terminal.getState(), '')).toHaveLength(2)
    expect(mod.terminal.getState().selected).toBe('')
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('')
  })

  it('waiting belongs only to its own group', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    mod.terminal.markWaiting('term-1')
    expect(mod.groupWaiting('/w/a')(mod.terminal.getState())).toBe(true)
    expect(mod.groupWaiting('/w/b')(mod.terminal.getState())).toBe(false)
  })

  it('closeAll clears tabs, layouts and the selection', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await mod.terminal.closeAll()
    expect(mod.terminal.getState()).toMatchObject({ tabs: [], layouts: [], activeBy: {}, selected: '', activeId: null })
  })

  it('revealDesk reveals the selected group without switching sessions', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    mod.terminal.selectWorktree('/w/b')
    const before = mod.terminal.getState().reveal
    mod.terminal.revealDesk()
    expect(mod.terminal.getState()).toMatchObject({ selected: '/w/b', activeId: null, reveal: before + 1 })
  })
})


it('a task tab is not named, a renamed one is', async () => {
  await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12, title: 'Fix login' }, 'Fix login')
  expect(mod.terminal.getState().tabs[0]).toMatchObject({ name: 'Fix login', named: false })
  mod.terminal.rename('term-1', 'My name')
  expect(mod.terminal.getState().tabs[0]).toMatchObject({ name: 'My name', named: true })
  await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12, title: 'Fix login' }, 'Custom')
  expect(mod.terminal.getState().tabs[1].named).toBe(true)
})

it('moveTab reorders within the worktree only', async () => {
  mod.terminal.setWorktrees(list)
  await open('/w/a')
  await open('/w/b')
  await open('/w/a')
  await open('/w/b')
  const before = mod.terminal.getState()
  mod.terminal.moveTab('tab-term-3', 0)
  const after = mod.terminal.getState()
  expect(after.layouts.map((l) => l.id)).toEqual(['tab-term-3', 'tab-term-2', 'tab-term-1', 'tab-term-4'])
  expect(mod.groupLayouts(after, '/w/b').map((l) => l.id)).toEqual(['tab-term-2', 'tab-term-4'])
  expect(after.tabs).toBe(before.tabs)
  expect(after.activeId).toBe(before.activeId)
})

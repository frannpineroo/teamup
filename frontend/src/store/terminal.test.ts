import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

let client: FakeClient
let mod: typeof import('./terminal')

beforeEach(async () => {
  client = installFakeClient()
  mod = await import('./terminal')
  mod.resetTerminalStore()
  localStorage.clear()
})

describe('terminal store', () => {
  it('starts collapsed with no tabs', () => {
    expect(mod.terminal.getState()).toMatchObject({ tabs: [], activeId: null, mode: 'collapsed', error: null })
  })

  it('opening a tab adds it, selects it and opens the panel', async () => {
    await mod.terminal.openTab('claude', 100, 30)
    expect(client.terminal.open).toHaveBeenCalledWith('claude', 100, 30, undefined)
    const s = mod.terminal.getState()
    expect(s.tabs).toHaveLength(1)
    expect(s.tabs[0]).toMatchObject({ cli: 'claude', title: 'Claude Code', exited: null })
    expect(s.activeId).toBe(s.tabs[0].id)
    expect(s.mode).toBe('open')
  })

  it('a failed open adds no tab and keeps the error for retry', async () => {
    client.terminal.open.mockRejectedValueOnce(new Error('pty failed'))
    await mod.terminal.openTab('claude')
    expect(mod.terminal.getState().tabs).toHaveLength(0)
    expect(mod.terminal.getState().error).toEqual({ message: 'pty failed', cli: 'claude' })
    await mod.terminal.retry()
    expect(mod.terminal.getState().tabs).toHaveLength(1)
    expect(mod.terminal.getState().error).toBeNull()
  })

  it('closing the active tab selects its neighbour and calls close', async () => {
    await mod.terminal.openTab('')
    await mod.terminal.openTab('claude')
    const [first, second] = mod.terminal.getState().tabs
    await mod.terminal.closeTab(second.id)
    expect(client.terminal.close).toHaveBeenCalledWith(second.id)
    expect(mod.terminal.getState().activeId).toBe(first.id)
  })

  it('marks an exited tab without removing it', async () => {
    await mod.terminal.openTab('')
    const id = mod.terminal.getState().tabs[0].id
    mod.terminal.markExited(id, 0)
    expect(mod.terminal.getState().tabs[0].exited).toBe(0)
  })

  it('toggle shows and hides; maximized toggles back to collapsed', () => {
    mod.terminal.toggle()
    expect(mod.terminal.getState().mode).toBe('open')
    mod.terminal.setMode('maximized')
    mod.terminal.toggle()
    expect(mod.terminal.getState().mode).toBe('collapsed')
  })

  it('remembers the height and clamps it', () => {
    mod.terminal.setHeight(50)
    expect(mod.terminal.getState().height).toBe(120)
    mod.terminal.setHeight(333)
    expect(localStorage.getItem('teamup.terminalHeight')).toBe('333')
  })

  it('openTab passes the task and keeps taskId on the tab', async () => {
    await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 })
    expect(client.terminal.open).toHaveBeenLastCalledWith('claude', 80, 24, { id: 'task-12', seq: 12 })
    expect(mod.terminal.getState().tabs.at(-1)).toMatchObject({ taskId: 'task-12', title: '#12 · Claude Code', exited: null })
  })

  it('focusTask selects the live tab of that task and opens the panel', async () => {
    await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 })
    await mod.terminal.openTab('', 80, 24)
    mod.terminal.setMode('collapsed')
    expect(mod.terminal.focusTask('task-12')).toBe(true)
    const s = mod.terminal.getState()
    expect(s.tabs.find((t) => t.id === s.activeId)?.taskId).toBe('task-12')
    expect(s.mode).toBe('open')
    mod.terminal.markExited(s.activeId!, 0)
    expect(mod.terminal.focusTask('task-12')).toBe(false)
    expect(mod.terminal.focusTask('task-99')).toBe(false)
  })

  it('retry after a failed task open reopens it for the same task', async () => {
    client.terminal.open.mockRejectedValueOnce(new Error('boom'))
    await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 })
    await mod.terminal.retry()
    expect(client.terminal.open).toHaveBeenLastCalledWith('claude', 80, 24, { id: 'task-12', seq: 12 })
  })
})

describe('leaving a project', () => {
  it('closeAll closes every tab and counts only live ones', async () => {
    await mod.terminal.openTab('shell')
    await mod.terminal.openTab('shell')
    const [first] = mod.terminal.getState().tabs
    mod.terminal.markExited(first.id, 0)
    expect(mod.liveTabCount(mod.terminal.getState())).toBe(1)
    await mod.terminal.closeAll()
    expect(mod.terminal.getState().tabs).toEqual([])
    expect(mod.terminal.getState().activeId).toBeNull()
    expect(client.terminal.close).toHaveBeenCalledTimes(2)
  })
})

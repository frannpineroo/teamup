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
    expect(client.terminal.open).toHaveBeenCalledWith('claude', 100, 30)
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
})

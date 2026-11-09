import { beforeEach, expect, it, vi } from 'vitest'
import { installFakeClient } from '../test/fakeClient'
import { resetTerminalStore, terminal } from '../store/terminal'
import { attachXterm, detachXterm, xtermCount } from './xtermRegistry'
vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())
const mock = vi.hoisted(() => ({ made: vi.fn(), open: vi.fn(), write: vi.fn(), dispose: vi.fn() }))
vi.mock('@xterm/xterm', () => ({ Terminal: class {
  options = {}; constructor() { mock.made() }
  open = mock.open; write = mock.write; dispose = mock.dispose
  loadAddon() {} attachCustomKeyEventHandler() {} focus() {}
  onData() { return { dispose() {} } } onResize() { return { dispose() {} } }
} }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }))
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }))
let client: ReturnType<typeof installFakeClient>
beforeEach(async () => {
  resetTerminalStore(); vi.clearAllMocks(); client = installFakeClient()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  await terminal.openTab('claude')
})
it('attaching twice reuses the same terminal and node', () => {
  const tab = terminal.getState().tabs[0], first = document.createElement('div'), second = document.createElement('div')
  attachXterm(tab, first); const node = first.firstChild
  detachXterm(tab.id); attachXterm(tab, second)
  expect(second.firstChild).toBe(node)
  expect(mock.made).toHaveBeenCalledTimes(1); expect(mock.open).toHaveBeenCalledTimes(1)
})
it('output while detached is written', () => {
  const tab = terminal.getState().tabs[0]
  attachXterm(tab, document.createElement('div')); detachXterm(tab.id)
  client.terminalRouter.data(tab.id, new TextEncoder().encode('background'))
  expect(mock.write).toHaveBeenCalledWith(new TextEncoder().encode('background'))
})
it('a session that leaves the store is disposed', () => {
  const tab = terminal.getState().tabs[0]
  attachXterm(tab, document.createElement('div')); terminal.exited(tab.id)
  expect(mock.dispose).toHaveBeenCalledTimes(1); expect(xtermCount()).toBe(0)
})
it('switching project and back keeps the same terminal node', () => {
  const tab = terminal.getState().tabs[0], first = document.createElement('div')
  attachXterm(tab, first); const node = first.firstChild
  detachXterm(tab.id); terminal.setProject('P2'); terminal.setProject('')
  const second = document.createElement('div'); attachXterm(tab, second)
  expect(second.firstChild).toBe(node); expect(mock.made).toHaveBeenCalledTimes(1)
  expect(client.terminal.close).not.toHaveBeenCalled()
})

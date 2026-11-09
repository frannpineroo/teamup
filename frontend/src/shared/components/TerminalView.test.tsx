import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installFakeClient } from '../../test/fakeClient'
import { resetTerminalStore, terminal, type TerminalTab } from '../../store/terminal'
import { TerminalView } from './TerminalView'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const xterm = vi.hoisted(() => ({ handle: null as ((e: KeyboardEvent) => boolean) | null }))
// xterm requires a browser canvas. Keep its key-handler boundary and fake rendering only.
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options = {}
    attachCustomKeyEventHandler(handle: (e: KeyboardEvent) => boolean) { xterm.handle = handle }
    loadAddon() {}
    open() {}
    onData() { return { dispose() {} } }
    onResize() { return { dispose() {} } }
    focus() {}
    dispose() {}
  },
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }))
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }))

const tab: TerminalTab = { project: '', openedAt: 0, id: 'term-1', cli: 'claude', title: 'Claude Code', name: 'Claude Code', named: false, active: true }
let client: ReturnType<typeof installFakeClient>
beforeEach(() => {
  client = installFakeClient()
  resetTerminalStore()
  terminal.addTab(tab, tab.project)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const event = (type: string, init: KeyboardEventInit = {}) => new KeyboardEvent(type, {
  key: 'Enter', shiftKey: true, cancelable: true, ...init,
})

it('writes LF once for Shift+Enter across keydown, keypress and keyup and clears waiting', () => {
  terminal.markWaiting(tab.id)
  render(<TerminalView tab={tab} visible focused />)
  const down = event('keydown')
  for (const e of [down, event('keypress'), event('keyup')]) expect(xterm.handle!(e)).toBe(false)
  expect(down.defaultPrevented).toBe(true)
  expect(client.terminal.write.mock.calls).toEqual([['term-1', '\n']])
  expect(terminal.getState().waiting).not.toContain('term-1')
})

it('leaves normal Enter and composition to xterm and blocks app shortcuts', () => {
  render(<TerminalView tab={tab} visible focused />)
  expect(xterm.handle!(event('keydown', { shiftKey: false }))).toBe(true)
  expect(xterm.handle!(event('keydown', { isComposing: true }))).toBe(true)
  expect(xterm.handle!(event('keydown', { key: 'd', code: 'KeyD', metaKey: true, shiftKey: false }))).toBe(false)
  expect(xterm.handle!(event('keydown', { key: '`', ctrlKey: true, shiftKey: false }))).toBe(false)
  expect(client.terminal.write).not.toHaveBeenCalled()
})

import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../../test/fakeClient'
import { resetTerminalStore, terminal } from '../../store/terminal'
import { Desk } from '../../views/Desk'
import { SessionProvider } from '../../store/session'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
// xterm needs a canvas; keep the real TerminalView lifecycle, events and host DOM.
const xterms = vi.hoisted(() => ({ instances: [] as { focus: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }[] }))
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options = {}
    focus = vi.fn()
    dispose = vi.fn()
    constructor() { xterms.instances.push(this) }
    attachCustomKeyEventHandler() {}
    loadAddon() {}
    open() {}
    write() {}
    onData() { return { dispose() {} } }
    onResize() { return { dispose() {} } }
  },
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }))
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }))

let client: FakeClient
beforeEach(() => {
  client = installFakeClient()
  resetTerminalStore()
  xterms.instances = []
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => vi.unstubAllGlobals())

async function setup() {
  await terminal.openTab('claude')
  render(<SessionProvider><Desk visible /></SessionProvider>)
  await screen.findByTestId('terminal-term-1')
}
const pane = (id: string) => screen.getByTestId(`terminal-${id}`).closest('.pane')!

it('splitting keeps the first terminal mounted and pane focus controls the terminal keyboard', async () => {
  await setup()
  const first = screen.getByTestId('terminal-term-1')
  fireEvent.click(screen.getByRole('button', { name: 'Split right' }))
  await vi.waitFor(() => expect(screen.getAllByRole('button', { name: 'Split right' })).toHaveLength(2))
  expect(screen.getByTestId('terminal-term-1')).toBe(first)
  expect(xterms.instances).toHaveLength(2)
  expect(xterms.instances[0].dispose).not.toHaveBeenCalled()
  expect(pane('term-2').classList.contains('on')).toBe(true)
  expect((pane('term-1') as HTMLElement).style.width).toBe('50%')
  fireEvent.mouseDown(pane('term-1'))
  expect(terminal.getState().activeId).toBe('term-1')
  expect(pane('term-1').classList.contains('on')).toBe(true)
  expect(pane('term-2').classList.contains('on')).toBe(false)
  expect(xterms.instances[0].focus).toHaveBeenCalledTimes(2)
  expect(xterms.instances[1].focus).toHaveBeenCalledTimes(1)
  await act(async () => terminal.split('column', 'term-1'))
  expect(screen.getByTestId('terminal-term-1')).toBe(first)
  expect(Array.from(document.querySelectorAll('.terminal-view')).map((el) => el.parentElement?.getAttribute('data-testid')))
    .toEqual(['terminal-term-1', 'terminal-term-2', 'terminal-term-3'])
  await act(async () => terminal.closeSession('term-3'))
  expect(screen.getByTestId('terminal-term-1')).toBe(first)
  expect((pane('term-1') as HTMLElement).style.height).toBe('100%')
})

it('outlines panes only while the tab is split', async () => {
  await setup()
  expect(pane('term-1').classList.contains('split')).toBe(false)
  await act(async () => terminal.split('row'))
  expect(pane('term-1').classList.contains('split')).toBe(true)
  expect(pane('term-2').classList.contains('split')).toBe(true)
  await act(async () => terminal.closeSession('term-2'))
  expect(pane('term-1').classList.contains('split')).toBe(false)
})

it('Close pane with a live process asks for confirmation and closes only that pane', async () => {
  await setup()
  await act(async () => terminal.split('row'))
  client.terminal.list.mockResolvedValue(terminal.getState().tabs.map((t) => ({ ...t, active: true })))
  fireEvent.click(pane('term-1').querySelector('[aria-label="Close pane"]')!)
  expect(await screen.findByRole('dialog', { name: 'Close terminal' })).toBeTruthy()
  expect(screen.getByText('Claude Code is still running. Close it anyway?')).toBeTruthy()
  expect(terminal.getState().tabs).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await vi.waitFor(() => expect(terminal.getState().tabs.map((t) => t.id)).toEqual(['term-2']))
})

it('divider arrows resize panes and respect their bounds', async () => {
  await setup()
  await act(async () => terminal.split('row'))
  const divider = screen.getByRole('separator')
  expect(divider.getAttribute('aria-orientation')).toBe('vertical')
  fireEvent.keyDown(divider, { key: 'ArrowRight' })
  expect(Number(divider.getAttribute('aria-valuenow'))).toBeCloseTo(0.55)
  expect(parseFloat((pane('term-1') as HTMLElement).style.width)).toBeCloseTo(55)
  for (let i = 0; i < 12; i++) fireEvent.keyDown(divider, { key: 'ArrowRight' })
  expect(Number(divider.getAttribute('aria-valuenow'))).toBe(0.85)
  await act(async () => terminal.split('column'))
  const horizontal = screen.getAllByRole('separator').find((el) => el.getAttribute('aria-orientation') === 'horizontal')!
  fireEvent.keyDown(horizontal, { key: 'ArrowDown' })
  expect(Number(horizontal.getAttribute('aria-valuenow'))).toBeCloseTo(0.55)
})

it('divider drag uses the split container fraction and ends on pointer cancellation', async () => {
  await setup()
  await act(async () => terminal.split('row'))
  const divider = screen.getByRole('separator')
  vi.spyOn(divider.parentElement!, 'getBoundingClientRect').mockReturnValue({ x: 100, y: 20, left: 100, top: 20, width: 400, height: 200, right: 500, bottom: 220, toJSON() {} })
  divider.setPointerCapture = vi.fn()
  divider.releasePointerCapture = vi.fn()
  vi.stubGlobal('PointerEvent', MouseEvent)
  fireEvent.pointerDown(divider, { button: 0, clientX: 300 })
  fireEvent.pointerMove(divider, { clientX: 380 })
  expect(Number(divider.getAttribute('aria-valuenow'))).toBeCloseTo(0.7)
  fireEvent.pointerCancel(divider)
  fireEvent.pointerMove(divider, { clientX: 180 })
  expect(Number(divider.getAttribute('aria-valuenow'))).toBeCloseTo(0.7)
})

it('the tab title follows the focused pane and waiting in any pane marks its one tab', async () => {
  await setup()
  await act(async () => terminal.split('row'))
  expect(screen.getAllByRole('tab')).toHaveLength(1)
  expect(screen.getByRole('tab', { name: 'Shell' })).toBeTruthy()
  act(() => terminal.markWaiting('term-1'))
  expect(screen.getByRole('tab', { name: 'Shell, waiting' })).toBeTruthy()
  fireEvent.mouseDown(pane('term-1'))
  expect(screen.getByRole('tab', { name: 'Claude Code, waiting' })).toBeTruthy()
})

it('keeps pane nodes mounted and DOM creation order through tab reorder and worktree switches', async () => {
  terminal.setWorktrees([{ path: '/w/a', main: true }, { path: '/w/b', main: false }])
  await terminal.openTab('claude', 80, 24, undefined, undefined, '/w/a')
  await terminal.openTab('codex', 80, 24, undefined, undefined, '/w/b')
  render(<Desk visible />)
  const first = screen.getByTestId('terminal-term-1')
  await act(async () => terminal.openTab('', 80, 24, undefined, undefined, '/w/a'))
  act(() => terminal.moveTab('tab-term-3', 0))
  act(() => terminal.select('term-1'))
  expect(screen.getByTestId('terminal-term-1')).toBe(first)
  expect(screen.getByTestId('terminal-term-2').hidden).toBe(true)
  expect(Array.from(document.querySelectorAll('.terminal-view')).map((el) => el.parentElement?.getAttribute('data-testid')))
    .toEqual(['terminal-term-1', 'terminal-term-2', 'terminal-term-3'])
  act(() => terminal.selectWorktree('/w/b'))
  expect(screen.getByTestId('terminal-term-1')).toBe(first)
  expect(first.hidden).toBe(true)
  expect(screen.getByTestId('terminal-term-2').hidden).toBe(false)
})


it('closing the tab requests one confirmation for every live pane', async () => {
  await setup()
  await act(async () => terminal.split('row'))
  client.terminal.list.mockResolvedValue(terminal.getState().tabs.map((t) => ({ ...t, active: true })))
  fireEvent.click(screen.getByRole('button', { name: 'Close Shell' }))
  expect(await screen.findByText('2 terminals are still running. Close them anyway?')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await vi.waitFor(() => expect(terminal.getState().layouts).toEqual([]))
  expect(terminal.getState().tabs).toEqual([])
})

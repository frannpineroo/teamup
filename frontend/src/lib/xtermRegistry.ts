import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { client } from '../client'
import { isShiftEnter, NEWLINE, shortcutFor } from './shortcuts'
import { terminalTheme } from './terminalTheme'
import { onThemeChange } from './theme'
import { subscribeTerminal, terminal, type TerminalTab } from '../store/terminal'

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
type Entry = { el: HTMLDivElement; fit(): void; focus(): void; dispose(): void }
const entries = new Map<string, Entry>()
subscribeTerminal(() => {
  const ids = new Set(terminal.getState().tabs.map((tab) => tab.id))
  for (const [id, entry] of entries) if (!ids.has(id)) {
    entries.delete(id)
    entry.dispose()
  }
})

function create(tab: TerminalTab, slot: HTMLElement): Entry {
  const el = document.createElement('div')
  el.className = 'terminal-view'
  slot.appendChild(el)
  const term = new Terminal({
    scrollback: 10_000,
    fontFamily: css('--mono') || 'ui-monospace, monospace',
    fontSize: 13,
    cursorBlink: true,
    allowProposedApi: false,
    theme: terminalTheme(),
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.loadAddon(new WebLinksAddon())
  term.attachCustomKeyEventHandler((e) => {
    if (isShiftEnter(e)) {
      if (e.type === 'keydown') {
        e.preventDefault()
        client.terminal.write(tab.id, NEWLINE)
        terminal.typed(tab.id)
      }
      return false
    }
    // App shortcuts and Ctrl+` belong to the app, not to the terminal program.
    return !(e.ctrlKey && e.key === '`') && !shortcutFor(e)
  })
  term.open(el)

  const offData = client.terminal.onData(tab.id, (bytes) => term.write(bytes))
  // The program ended: the tab goes away, like a closed browser tab.
  const offExit = client.terminal.onExit(tab.id, () => queueMicrotask(() => terminal.exited(tab.id)))
  const input = term.onData((data) => {
    client.terminal.write(tab.id, data)
    terminal.typed(tab.id)
  })
  const resize = term.onResize(({ cols, rows }) => client.terminal.resize(tab.id, cols, rows))
  const observer = new ResizeObserver(() => {
    if (el.offsetParent !== null) fit.fit()
  })
  observer.observe(el)
  const offTheme = onThemeChange(() => {
    term.options.theme = terminalTheme()
  })
  return { el, fit: () => fit.fit(), focus: () => term.focus(), dispose: () => {
    offTheme(); observer.disconnect(); input.dispose(); resize.dispose()
    offData(); offExit(); term.dispose(); el.remove()
  } }
}

export function attachXterm(tab: TerminalTab, slot: HTMLElement): { fit(): void; focus(): void } {
  let entry = entries.get(tab.id)
  if (!entry) {
    entry = create(tab, slot)
    entries.set(tab.id, entry)
  }
  slot.appendChild(entry.el)
  return entry
}
export function detachXterm(id: string): void { entries.get(id)?.el.remove() }
export function xtermCount(): number { return entries.size }

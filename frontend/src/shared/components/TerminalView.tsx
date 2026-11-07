import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useRef } from 'react'
import { client } from '../../client'
import { isShiftEnter, NEWLINE, shortcutFor } from '../../lib/shortcuts'
import { terminalTheme } from '../../lib/terminalTheme'
import { onThemeChange } from '../../lib/theme'
import { terminal, type TerminalTab } from '../../store/terminal'

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** One xterm per tab. It stays mounted while hidden so the scrollback survives tab
 * switches. Output goes from the client straight into xterm, never through React state. */
export function TerminalView({ tab, visible, focused }: { tab: TerminalTab; visible: boolean; focused: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const termRef = useRef<Terminal | null>(null)

  useEffect(() => {
    const el = host.current
    if (!el) return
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
    termRef.current = term
    fitRef.current = fit

    const offData = client.terminal.onData(tab.id, (bytes) => term.write(bytes))
    // The program ended: the tab goes away, like a closed browser tab.
    const offExit = client.terminal.onExit(tab.id, () => terminal.exited(tab.id))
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

    return () => {
      offTheme()
      observer.disconnect()
      input.dispose()
      resize.dispose()
      offData()
      offExit()
      term.dispose()
    }
  }, [tab.id])

  useEffect(() => {
    if (!visible) return
    fitRef.current?.fit()
    if (focused) termRef.current?.focus()
  }, [visible, focused])

  return <div ref={host} className="terminal-view" hidden={!visible} data-testid={`terminal-${tab.id}`} />
}

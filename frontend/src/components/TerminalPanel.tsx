import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { client } from '../client'
import { terminal, useTerminal, type TerminalTab } from '../store/terminal'
import { CliMenu } from './CliMenu'
import { Dialog } from './Dialog'
import { TerminalView } from './TerminalView'

/** The terminal panel under the main view: tabs, [+] menu, maximize and collapse, a
 * draggable height, and Ctrl+` to show or hide it. */
export function TerminalPanel() {
  const tabs = useTerminal((s) => s.tabs)
  const activeId = useTerminal((s) => s.activeId)
  const mode = useTerminal((s) => s.mode)
  const height = useTerminal((s) => s.height)
  const error = useTerminal((s) => s.error)
  const [supported, setSupported] = useState<boolean | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirm, setConfirm] = useState<TerminalTab | null>(null)
  const panel = useRef<HTMLElement>(null)

  useEffect(() => {
    void client.terminal.supported().then(setSupported, () => setSupported(false))
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === '`') {
        e.preventDefault()
        terminal.toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const requestClose = async (tab: TerminalTab) => {
    const running = tab.exited === null && (await client.terminal.list().catch(() => [])).some((t) => t.id === tab.id && t.active)
    if (running) setConfirm(tab)
    else await terminal.closeTab(tab.id)
  }

  const startResize = (e: ReactPointerEvent) => {
    const startY = e.clientY
    const startHeight = height
    const move = (ev: PointerEvent) => terminal.setHeight(startHeight + (startY - ev.clientY))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  if (supported === null) return null
  const collapsed = mode === 'collapsed'

  return (
    <section
      ref={panel}
      className={`terminal-panel terminal-${mode}`}
      style={mode === 'open' ? { height } : undefined}
      aria-label="Terminal"
    >
      {mode === 'open' && <div className="terminal-resize" role="separator" aria-orientation="horizontal" onPointerDown={startResize} />}
      <div className="terminal-bar">
        <div className="terminal-tabs" role="tablist">
          {tabs.map((tab) => (
            <div key={tab.id} className="terminal-tab-wrap">
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === activeId}
                data-exited={tab.exited !== null}
                className={tab.id === activeId ? 'terminal-tab on' : 'terminal-tab'}
                onClick={() => {
                  terminal.select(tab.id)
                  if (collapsed) terminal.setMode('open')
                }}
              >
                {tab.title}
              </button>
              <button type="button" className="terminal-tab-close" aria-label={`Close ${tab.title}`} onClick={() => void requestClose(tab)}>
                ×
              </button>
            </div>
          ))}
          {supported && (
            <div className="terminal-new">
              <button type="button" className="icon-btn" aria-label="New terminal" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
                +
              </button>
              {menuOpen && (
                <CliMenu
                  onClose={() => setMenuOpen(false)}
                  onPick={(cli) => {
                    setMenuOpen(false)
                    void terminal.openTab(cli)
                  }}
                />
              )}
            </div>
          )}
        </div>
        <div className="terminal-actions">
          {mode === 'maximized' ? (
            <button type="button" className="icon-btn" aria-label="Restore terminal" onClick={() => terminal.setMode('open')}>
              ⤡
            </button>
          ) : (
            <button type="button" className="icon-btn" aria-label="Maximize terminal" onClick={() => terminal.setMode('maximized')}>
              ⤢
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label={collapsed ? 'Show terminal' : 'Hide terminal'}
            onClick={() => terminal.setMode(collapsed ? 'open' : 'collapsed')}
          >
            {collapsed ? '▴' : '▾'}
          </button>
        </div>
      </div>
      {!supported && <p className="terminal-empty">The terminal is not available on Windows yet</p>}
      {error && !collapsed && (
        <div className="terminal-error" role="alert">
          <span>{error.message}</span>
          <button type="button" onClick={() => void terminal.retry()}>
            Retry
          </button>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => terminal.dismissError()}>
            ×
          </button>
        </div>
      )}
      <div className="terminal-body" hidden={collapsed}>
        {tabs.map((tab) => (
          <TerminalView key={tab.id} tab={tab} visible={!collapsed && tab.id === activeId} />
        ))}
      </div>
      {confirm && (
        <Dialog label="Close terminal" onClose={() => setConfirm(null)}>
          <div className="modal-body">
            <p>{confirm.title} is still running. Close it anyway?</p>
            <div className="composer-row">
              <button className="btn" type="button" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  const id = confirm.id
                  setConfirm(null)
                  void terminal.closeTab(id)
                }}
              >
                Close
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  )
}

import { useCloseTerminal } from '../shared/components/CloseTerminal'
import { Start } from '../shared/components/Start'
import { TerminalTabs } from '../shared/components/TerminalTabs'
import { TerminalView } from '../shared/components/TerminalView'
import type { TerminalLayout } from '../lib/terminalLayout'
import { terminal, useTerminal } from '../store/terminal'

/** Desk: where the user works. Full-size terminals, or Start when none is open. Stays
 * mounted while another view is up so every xterm keeps its session and scrollback. */
export function Desk({ visible, layout }: { visible: boolean; layout: TerminalLayout }) {
  const tabs = useTerminal((s) => s.tabs)
  const activeId = useTerminal((s) => s.activeId)
  const error = useTerminal((s) => s.error)
  const close = useCloseTerminal()
  return (
    <section className="desk" hidden={!visible} aria-label="Desk">
      {error && (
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
      {tabs.length === 0 ? (
        <Start />
      ) : (
        <>
          {layout === 'tabs' && <TerminalTabs onClose={close.request} />}
          <div className="terminal-body">
            {tabs.map((tab) => (
              <TerminalView key={tab.id} tab={tab} visible={visible && tab.id === activeId} />
            ))}
          </div>
        </>
      )}
      {close.dialog}
    </section>
  )
}

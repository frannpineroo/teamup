import { useEffect } from 'react'
import { useCloseTerminal } from '../shared/components/CloseTerminal'
import { DeskEmpty } from '../shared/components/DeskEmpty'
import { Start } from '../shared/components/Start'
import { ProjectTerminalTabs, TerminalTabs, type StartTab } from '../shared/components/TerminalTabs'
import { TabPanes } from '../shared/components/TabPanes'
import { activeLayout, groupLayouts, terminal, useTerminal, type TerminalTab } from '../store/terminal'
import { Button } from '../shared/components/Button'

/** Desk: where the user works. Full-size terminals, or Start when none is open. Stays
 * mounted while another view is up so every xterm keeps its session and scrollback. `start`
 * adds Home's fixed Start tab; while it is on, Start shows under the tabs. */
export function Desk({ visible, start, empty = 'start' }: { visible: boolean; start?: StartTab; empty?: 'start' | 'project' }) {
  const group = useTerminal((s) => s.selected)
  const hasTabs = useTerminal((s) => groupLayouts(s, s.selected).length > 0)
  const layout = useTerminal(activeLayout)
  const error = useTerminal((s) => s.error)
  const close = useCloseTerminal()
  const closeTab = (tab: TerminalTab) => {
    const layout = terminal.getState().layouts.find((l) => l.focus === tab.id)
    if (layout) close.requestLayout(layout.id)
  }
  const onScreen = visible && !start?.on
  useEffect(() => {
    terminal.setDeskVisible(onScreen)
    return () => terminal.setDeskVisible(false)
  }, [onScreen])
  return (
    <section className="desk" hidden={!visible} aria-label="Desk">
      {error && (
        <div className="terminal-error" role="alert">
          <span>{error.message}</span>
          <button type="button" onClick={() => void terminal.retry()}>
            Retry
          </button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            aria-label="Dismiss"
            onClick={() => terminal.dismissError()}
            icon="×"
          />
        </div>
      )}
      {hasTabs && (empty === 'project'
        ? <ProjectTerminalTabs group={group} onClose={closeTab} start={start} />
        : <TerminalTabs group={group} onClose={closeTab} start={start} />)}
      {hasTabs ? (start?.on && <Start />) : (empty === 'project' ? <DeskEmpty /> : <Start />)}
      <div className="terminal-body" hidden={!hasTabs || start?.on}>
        <TabPanes layout={layout} visible={onScreen} />
      </div>
      {close.dialog}
    </section>
  )
}

import { useState } from 'react'
import { client } from '../../client'
import { paneIds } from '../../lib/panes'
import { groupLayouts, terminal, type TerminalTab } from '../../store/terminal'
import { Dialog } from './Dialog'
import { Button } from './Button'

type CloseRequest = { ids: string[]; layoutId?: string }
type Confirmation = CloseRequest & { running: TerminalTab[] }

/** Close sessions or a layout; ask once when any of their programs is still running. */
export function useCloseTerminal() {
  const [confirm, setConfirm] = useState<Confirmation | null>(null)
  const close = async (request: CloseRequest) => {
    if (request.layoutId) await terminal.closeLayout(request.layoutId)
    else await Promise.all(request.ids.map((id) => terminal.closeSession(id)))
  }
  const request = (pending: CloseRequest, confirmOnFailure = false) => {
    void (async () => {
      const live = await client.terminal.list().catch(() => confirmOnFailure ? null : [])
      const running = terminal.getState().tabs.filter((tab) => pending.ids.includes(tab.id) && (live === null || live.some((t) => t.id === tab.id && t.active)))
      if (running.length) setConfirm({ ...pending, running })
      else await close(pending)
    })()
  }
  const requestSession = (tab: TerminalTab) => request({ ids: [tab.id] })
  const requestLayout = (layoutId: string) => {
    const layout = terminal.getState().layouts.find((l) => l.id === layoutId)
    if (layout) request({ ids: paneIds(layout.root), layoutId })
  }
  const requestGroup = (group: string) => request({ ids: groupLayouts(terminal.getState(), group).flatMap((l) => paneIds(l.root)) }, true)
  const dialog = confirm ? (
    <Dialog label="Close terminal" onClose={() => setConfirm(null)}>
      <div className="modal-body">
        <p>{confirm.running.length === 1
          ? `${confirm.running[0].name} is still running. Close it anyway?`
          : `${confirm.running.length} terminals are still running. Close them anyway?`}</p>
        <div className="composer-row">
          <Button type="button" onClick={() => setConfirm(null)}>Cancel</Button>
          <Button type="button" variant="danger" onClick={() => {
            const pending = confirm
            setConfirm(null)
            void close(pending)
          }}>Close</Button>
        </div>
      </div>
    </Dialog>
  ) : null
  return { requestSession, requestLayout, requestGroup, dialog }
}

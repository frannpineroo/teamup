import { useState } from 'react'
import { client } from '../../client'
import { terminal, type TerminalTab } from '../../store/terminal'
import { Dialog } from './Dialog'
import { Button } from './Button'

/** Close a terminal; ask first when its program is still doing something. */
export function useCloseTerminal() {
  const [confirm, setConfirm] = useState<TerminalTab | null>(null)
  const request = (tab: TerminalTab) => {
    void (async () => {
      const running = (await client.terminal.list().catch(() => [])).some((t) => t.id === tab.id && t.active)
      if (running) setConfirm(tab)
      else await terminal.closeTab(tab.id)
    })()
  }
  const dialog = confirm ? (
    <Dialog label="Close terminal" onClose={() => setConfirm(null)}>
      <div className="modal-body">
        <p>{confirm.name} is still running. Close it anyway?</p>
        <div className="composer-row">
          <Button type="button" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button
            type="button" variant="danger"
            onClick={() => {
              const id = confirm.id
              setConfirm(null)
              void terminal.closeTab(id)
            }}
          >
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  ) : null
  return { request, dialog }
}

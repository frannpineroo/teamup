import { Dialog } from './Dialog'

/** Confirms leaving a project while terminals still run. */
export function LeaveDialog({ count, onCancel, onConfirm }: { count: number; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Dialog label="Close terminals" onClose={onCancel}>
      <div className="modal-body">
        <h2>Close terminals?</h2>
        <p>{count === 1 ? '1 terminal is open and will be closed.' : `${count} terminals are open and will be closed.`}</p>
        <div className="composer-row">
          <button className="btn" type="button" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn primary" type="button" onClick={onConfirm}>
            Close terminals
          </button>
        </div>
      </div>
    </Dialog>
  )
}

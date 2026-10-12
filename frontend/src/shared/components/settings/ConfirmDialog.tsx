import { Dialog } from '../Dialog'

export function ConfirmDialog({
  label,
  text,
  confirm,
  onCancel,
  onConfirm,
}: {
  label: string
  text: string
  confirm: string
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog label={label} onClose={onCancel}>
      <div className="modal-body">
        <h2>{label}</h2>
        <p>{text}</p>
        <div className="composer-row">
          <button className="btn" type="button" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn danger" type="button" onClick={onConfirm}>
            {confirm}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

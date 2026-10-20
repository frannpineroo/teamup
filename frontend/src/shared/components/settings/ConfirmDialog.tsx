import { Dialog } from '../Dialog'
import { Button } from '../Button'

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
        <h2 className="section-head">{label}</h2>
        <p>{text}</p>
        <div className="composer-row">
          <Button type="button" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger" type="button" onClick={onConfirm}>
            {confirm}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

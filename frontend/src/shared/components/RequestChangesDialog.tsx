import { useState } from 'react'
import { Button } from './Button'
import { Dialog } from './Dialog'

/** Asking for changes always says what to change: the agent reads this note. */
export function RequestChangesDialog({ onCancel, onSend }: { onCancel(): void; onSend(note: string): void }) {
  const [note, setNote] = useState('')
  return (
    <Dialog label="Request changes" onClose={onCancel}>
      <div className="modal-body">
        <h2>Request changes</h2>
        <textarea aria-label="Note" autoFocus rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="composer-row">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" disabled={!note.trim()} onClick={() => onSend(note.trim())}>
            Request changes
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

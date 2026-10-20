import { useRef, useState } from 'react'
import { client } from '../../../client'
import { Dialog } from '../Dialog'
import { useSession } from '../../../store/session'
import { message } from './message'
import { Button } from '../Button'

export function DangerZone({ workspaceId, name }: { workspaceId: string; name: string }) {
  const { refresh, closeProject } = useSession()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)

  async function remove() {
    if (busyRef.current || typed !== name) return
    busyRef.current = true
    setError(null)
    try {
      await client.deleteWorkspace(workspaceId)
      await refresh()
      closeProject()
    } catch (err) {
      setError(message(err))
      busyRef.current = false
    }
  }

  return (
    <div className="settings-block danger-zone">
      <h2 className="section-head">Danger zone</h2>
      <Button variant="danger" type="button" onClick={() => setOpen(true)}>
        Delete project…
      </Button>
      {open && (
        <Dialog label="Delete project" onClose={() => setOpen(false)}>
          <div className="modal-body admin-form">
            <h2 className="section-head">Delete {name}?</h2>
            <p>Tasks, chats and history of this project are deleted for everyone. This cannot be undone.</p>
            <label>
              Type the project name
              <input value={typed} onChange={(e) => setTyped(e.target.value)} />
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="composer-row">
              <Button type="button" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button variant="danger" type="button" disabled={typed !== name} onClick={() => void remove()}>
                Delete
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}

import { useRef, useState } from 'react'
import { client } from '../../../client'
import { errorCode } from '../../../client/types'
import { useSession } from '../../../store/session'
import { message } from './message'
import { ConfirmDialog } from './ConfirmDialog'
import { Button } from '../Button'

export function LeaveProject({ workspaceId, myId }: { workspaceId: string; myId: string }) {
  const { refresh, closeProject } = useSession()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)

  async function leave() {
    if (busyRef.current) return
    busyRef.current = true
    setAsking(false)
    setError(null)
    try {
      await client.removeMember(workspaceId, myId)
      await refresh()
      closeProject()
    } catch (err) {
      setError(errorCode(err) === 'conflict' ? 'Transfer ownership first' : message(err))
      busyRef.current = false
    }
  }

  return (
    <div className="settings-block">
      <Button type="button" onClick={() => setAsking(true)}>
        Leave project…
      </Button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {asking && (
        <ConfirmDialog
          label="Leave project"
          text="You will lose access to this project."
          confirm="Leave"
          onCancel={() => setAsking(false)}
          onConfirm={() => void leave()}
        />
      )}
    </div>
  )
}

import { useRef, useState } from 'react'
import { useSession } from '../../../store/session'
import { liveTabCount, terminal } from '../../../store/terminal'
import { message } from './message'
import { ConfirmDialog } from './ConfirmDialog'
import { Button } from '../Button'

export function Account() {
  const { session, signOut } = useSession()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const go = async () => {
    if (busy.current) return
    busy.current = true
    setAsking(false)
    setError(null)
    try {
      await signOut()
    } catch (err) {
      setError(message(err))
    } finally {
      busy.current = false
    }
  }
  return (
    <>
      <h1>Account</h1>
      <div className="settings-block">
        <h2 className="section-head">{session.user.name}</h2>
        <p className="mute">{session.user.email}</p>
      </div>
      <div className="settings-block">
        <Button type="button" onClick={() => (liveTabCount(terminal.getState()) > 0 ? setAsking(true) : void go())}>
          Sign out
        </Button>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {asking && (
        <ConfirmDialog label="Sign out" text="Running terminals will be closed" confirm="Sign out" onCancel={() => setAsking(false)} onConfirm={() => void go()} />
      )}
    </>
  )
}

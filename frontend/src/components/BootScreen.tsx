import { useState } from 'react'
import type { LoadState } from '../store/status'

type BootScreenState = Exclude<LoadState, { status: 'ready' }>

export function BootScreen({
  state,
  onRetry,
  onJoin,
}: {
  state: BootScreenState
  onRetry: () => void
  /** Present when the user has no workspace: joins an org with an invitation token. */
  onJoin?: (token: string) => void
}) {
  const [token, setToken] = useState('')
  if (state.status === 'loading') {
    return (
      <div className="boot-screen" role="status">
        Loading workspace…
      </div>
    )
  }

  return (
    <div className="boot-screen" role="alert">
      <h1>Could not load workspace</h1>
      <p>{state.message}</p>
      <button className="btn primary" type="button" onClick={onRetry}>
        Retry
      </button>
      {onJoin && (
        <form
          className="admin-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (token.trim()) onJoin(token.trim())
          }}
        >
          <label>
            Invitation token
            <input value={token} onChange={(e) => setToken(e.target.value)} />
          </label>
          <button className="btn" type="submit">
            Join
          </button>
        </form>
      )}
    </div>
  )
}

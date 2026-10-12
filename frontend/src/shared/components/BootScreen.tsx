import type { LoadState } from '../../store/status'
import { Button } from './Button'

type BootScreenState = Exclude<LoadState, { status: 'ready' }> | { status: 'signed-out' }

export function BootScreen({
  state,
  onRetry,
  loadingText = 'Loading project…',
}: {
  state: BootScreenState
  onRetry: () => void
  loadingText?: string
}) {
  if (state.status === 'loading') {
    return (
      <div className="boot-screen" role="status">
        {loadingText}
      </div>
    )
  }

  if (state.status === 'signed-out') {
    return (
      <div className="boot-screen" role="status">
        <h1>Signed out</h1>
        <Button variant="primary" type="button" onClick={onRetry}>
          Sign in
        </Button>
      </div>
    )
  }

  return (
    <div className="boot-screen" role="alert">
      <h1>Could not load project</h1>
      <p>{state.message}</p>
      <Button variant="primary" type="button" onClick={onRetry}>
        Retry
      </Button>
    </div>
  )
}

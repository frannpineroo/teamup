import type { LoadState } from '../../store/status'
import { Button } from './Button'

type BootScreenState = Exclude<LoadState, { status: 'ready' }>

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
        <span className="boot-logo" aria-hidden>t</span>
        <span>{loadingText}</span>
      </div>
    )
  }

  return (
    <div className="boot-screen" role="alert">
      <span className="boot-logo" aria-hidden>t</span>
      <h1>Could not load project</h1>
      <p>{state.message}</p>
      <Button variant="primary" type="button" onClick={onRetry}>
        Retry
      </Button>
    </div>
  )
}

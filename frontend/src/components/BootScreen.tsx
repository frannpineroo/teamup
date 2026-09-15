import type { LoadState } from '../store/status'

type BootScreenState = Exclude<LoadState, { status: 'ready' }>

export function BootScreen({
  state,
  onRetry,
}: {
  state: BootScreenState
  onRetry: () => void
}) {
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
    </div>
  )
}

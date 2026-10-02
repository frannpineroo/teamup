import type { LoadState } from '../store/status'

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
        {loadingText}
      </div>
    )
  }

  return (
    <div className="boot-screen" role="alert">
      <h1>Could not load project</h1>
      <p>{state.message}</p>
      <button className="btn primary" type="button" onClick={onRetry}>
        Retry
      </button>
    </div>
  )
}

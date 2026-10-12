import type { LoadState } from '../../store/status'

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
        <button className="btn primary" type="button" onClick={onRetry}>
          Sign in
        </button>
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

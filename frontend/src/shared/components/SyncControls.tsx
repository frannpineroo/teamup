import type { GitSync } from '../../client/types'
import type { GitBusy } from '../../store/gitActions'

/** Ahead/behind indicator plus Pull and Push (Publish without an upstream). Disabled
 * buttons say why in their title. */
export function SyncControls({ sync, busy, onPull, onPush }: { sync: GitSync | null; busy: GitBusy; onPull(): void; onPush(): void }) {
  const noRemote = !sync?.hasRemote
  const detached = Boolean(sync?.detached)
  const upstream = sync?.upstream ?? ''
  const label = noRemote ? 'No remote' : detached ? 'Detached' : upstream ? `↑${sync!.ahead} ↓${sync!.behind}` : 'No upstream'

  const pullWhy = busy
    ? 'Another git action is running'
    : noRemote
      ? 'This repository has no origin remote'
      : detached
        ? 'Switch to a branch first'
        : !upstream
          ? 'This branch has no upstream yet'
          : sync!.behind === 0
            ? 'Up to date with ' + upstream
            : ''
  const pushWhy = busy
    ? 'Another git action is running'
    : noRemote
      ? 'This repository has no origin remote'
      : detached
        ? 'Switch to a branch first'
        : upstream && sync!.ahead === 0
          ? 'Nothing to push'
          : ''

  return (
    <div className="sync-controls">
      <span className="sync-state" title={upstream || undefined}>
        {label}
      </span>
      <button className="btn" type="button" aria-label="Pull" disabled={Boolean(pullWhy)} title={pullWhy || `Pull from ${upstream}`} onClick={onPull}>
        {busy === 'pull' ? 'Pulling…' : 'Pull'}
      </button>
      <button
        className="btn"
        type="button"
        aria-label={upstream ? 'Push' : 'Publish'}
        disabled={Boolean(pushWhy)}
        title={pushWhy || (upstream ? `Push to ${upstream}` : 'Publish this branch on origin')}
        onClick={onPush}
      >
        {busy === 'push' ? (upstream ? 'Pushing…' : 'Publishing…') : upstream ? 'Push' : 'Publish'}
      </button>
    </div>
  )
}

import { terminal } from '../../store/terminal'
import type { GitActionError } from '../../store/gitActions'
import { Button } from './Button'

const HELP: Record<string, string> = {
  diverged: 'Your branch and its upstream have diverged. Resolve it in the terminal.',
  push_rejected: 'The remote has commits you do not have. Pull first.',
}

/** The last git action's failure, with git's message and the way out. */
export function GitErrorBanner({ error, onDismiss, onPull }: { error: GitActionError; onDismiss(): void; onPull(): void }) {
  const openTerminal = () => {
    const { tabs, activeId } = terminal.getState()
    if (tabs.length === 0) void terminal.openTab('')
    else terminal.select(activeId ?? tabs[0].id)
  }
  const wantsTerminal = error.code === 'diverged' || error.code === 'git_failed'
  return (
    <div className="git-error" role="alert">
      <div>
        {HELP[error.code] && <p>{HELP[error.code]}</p>}
        <p className="mute">{error.message}</p>
      </div>
      {wantsTerminal && (
        <Button type="button" onClick={openTerminal}>
          Open terminal
        </Button>
      )}
      {error.code === 'push_rejected' && (
        <Button type="button" onClick={onPull}>
          Pull
        </Button>
      )}
      <Button variant="ghost" size="sm" iconOnly type="button" aria-label="Dismiss" onClick={onDismiss} icon="×" />
    </div>
  )
}

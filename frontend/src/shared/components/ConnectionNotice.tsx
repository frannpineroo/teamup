import type { ConnectionStatus } from '../../client/types'
import { useDomain } from '../../store/workspace'

const TEXT: Record<Exclude<ConnectionStatus, 'live'>, string> = {
  offline: 'Offline',
  connecting: 'Reconnecting…',
  syncing: 'Syncing…',
  error: 'Connection error',
}

/** A quiet line at the bottom while the connection is not live; nothing when it is. */
export function ConnectionNotice() {
  const { connection } = useDomain()
  if (connection === 'live') return null
  return (
    <div className="connection-notice" role="status" aria-label="Connection" data-status={connection}>
      {TEXT[connection]}
    </div>
  )
}

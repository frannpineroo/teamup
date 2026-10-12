import { displayName } from '../../lib/names'
import { useActivityNotifications } from '../../store/notifications'
import { useDomain } from '../../store/workspace'
import { Presence } from './ui'
import { Button } from './Button'

/** Teammates' work as toasts at the bottom right; they go away on their own. */
export function Notifications() {
  const { items, dismiss } = useActivityNotifications()
  const { index, openFile, openTask, openMember } = useDomain()
  if (items.length === 0) return null
  return (
    <div className="notifications" role="status" aria-label="Notifications">
      {items.map((e) => {
        const actor = index.membersById.get(e.actorId)
        const name = actor ? displayName(actor) : 'Someone'
        const open = () => {
          if (e.file) openFile(e.file)
          else if (e.taskId) openTask(e.taskId)
          else if (actor) openMember(actor.id)
          dismiss(e.id)
        }
        return (
          <div key={e.id} className="notification">
            <button type="button" className="notification-main" aria-label={`Open notification: ${name} ${e.text}`} onClick={open}>
              {actor && <Presence member={actor} />}
              <span>
                <b>{name}</b> {e.text}
              </span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              aria-label="Dismiss"
              onClick={() => dismiss(e.id)}
              icon="×"
            />
          </div>
        )
      })}
    </div>
  )
}

import { useEffect } from 'react'
import { alerts, openTarget, useAlerts } from '../../store/alerts'
import { assignments } from '../../store/assignments'
import { useSession } from '../../store/session'
import { Button } from './Button'

/** Keeps alerts listening while there is a session. Root calls it, not the shells: a project's
 * boot screen shows neither, and what arrives meanwhile must not be lost. */
export function useAlertsRunning() {
  const { session, screen, openProject } = useSession()
  const project = screen.kind === 'project' ? (session?.workspaces.find((w) => w.id === screen.id)?.name ?? null) : null
  useEffect(() => alerts.setProject(project), [project])
  useEffect(() => alerts.setOpenProject(openProject), [openProject])
  useEffect(() => alerts.start(), [])
  useEffect(() => assignments.start(), [])
}

/** What waits for the user, at the bottom right, until they open or dismiss it. */
export function Alerts() {
  const items = useAlerts()
  if (items.length === 0) return null
  return (
    <div className="notifications" role="status" aria-label="Alerts">
      {items.map((a) => (
        <div key={a.key} className="notification">
          <button
            type="button"
            className="notification-main"
            onClick={() => {
              openTarget(a.target)
              alerts.dismiss(a.key)
            }}
          >
            <span>
              <b>{a.title}</b>
              <small>{a.body}</small>
            </span>
          </button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            aria-label="Dismiss"
            onClick={() => alerts.dismiss(a.key)}
            icon="×"
          />
        </div>
      ))}
    </div>
  )
}

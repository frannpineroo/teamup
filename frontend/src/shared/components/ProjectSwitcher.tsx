import { useEffect, useRef, useState } from 'react'
import { useWorkspacesWithUnseen } from '../../store/assignments'
import { othersWaiting, projectWaiting, useTerminal } from '../../store/terminal'
import { useSession } from '../../store/session'
import { useDomain } from '../../store/workspace'
import { NewProjectDialog } from './ProjectDialogs'

/** The project name at the top of the sidebar: switch project, new project, settings, Home. */
export function ProjectSwitcher() {
  const { session, openProject, goHome, refresh } = useSession()
  const { workspace, openView } = useDomain()
  const terminalState = useTerminal((s) => s)
  const waitingElsewhere = othersWaiting(terminalState)
  const withNew = useWorkspacesWithUnseen()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const others = session.workspaces.filter((w) => w.id !== workspace.id).sort((a, b) => a.name.localeCompare(b.name))
  const pick = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }

  return (
    <div className="project-switcher" ref={box}>
      <button className="project-switcher-btn" type="button" aria-label={`${workspace.name}${waitingElsewhere ? ", agent waiting in another project" : ""}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>{workspace.name}</b>
        {waitingElsewhere && <i className="tab-waiting" aria-hidden />}
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div className="project-menu" role="menu">
          {others.map((w) => (
            <button
              key={w.id}
              role="menuitem"
              aria-label={`${w.name}${projectWaiting(w.id)(terminalState) ? ", agent waiting" : ""}${withNew.has(w.id) ? ", new tasks for you" : ""}`}
              type="button"
              onClick={pick(() => openProject(w.id))}
            >
              {w.name}
              {projectWaiting(w.id)(terminalState) && <i className="tab-waiting" aria-hidden />}
              {withNew.has(w.id) && <i className="new-dot" aria-hidden />}
              {/* Same-named projects stay apart by their repository. */}
              {w.repoUrl && <span className="mute"> {w.repoUrl}</span>}
            </button>
          ))}
          {others.length > 0 && <hr />}
          <button role="menuitem" type="button" onClick={pick(() => setCreating(true))}>
            New project…
          </button>
          <button role="menuitem" type="button" onClick={pick(() => openView('settings'))}>
            Settings
          </button>
          <button role="menuitem" type="button" onClick={pick(() => goHome())}>
            Back to Home
          </button>
        </div>
      )}
      {creating && (
        <NewProjectDialog
          onClose={() => setCreating(false)}
          onCreated={async (ws) => {
            await refresh()
            setCreating(false)
            openProject(ws.id)
          }}
        />
      )}
    </div>
  )
}

import { useTerminal } from '../../store/terminal'
import { useDomain } from '../../store/workspace'
import { ProjectSwitcher } from './ProjectSwitcher'
import { SettingsNav } from './SettingsNav'
import { TaskList } from './TaskList'
import { TeamList } from './TeamList'
import { TerminalList } from './TerminalList'

/** The one sidebar: project and Search on top, then what the current view lists. Overview
 * has no sidebar; App does not mount it there. */
export function Sidebar({ onCollapse }: { onCollapse(): void }) {
  const { view, dispatch } = useDomain()
  const layout = useTerminal((s) => s.layout)
  return (
    <aside className="sidebar" data-view={view}>
      <div className="sidebar-head">
        <ProjectSwitcher />
        <button type="button" className="icon-btn" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={onCollapse}>
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M10 4l-4 4 4 4" />
          </svg>
        </button>
      </div>

      <button type="button" className="side-search" onClick={() => dispatch({ type: 'set-palette', open: true })}>
        Search
        <span className="kbd">⌘K</span>
      </button>

      {view === 'terminal' && layout === 'sidebar' && <TerminalList />}
      {view === 'tasks' && <TaskList />}
      {view === 'team' && <TeamList />}
      {view === 'settings' && <SettingsNav />}
    </aside>
  )
}

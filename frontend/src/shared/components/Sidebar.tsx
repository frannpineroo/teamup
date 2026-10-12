import { useDomain } from '../../store/workspace'
import { ConnectedList } from './ConnectedList'
import { ProjectSwitcher } from './ProjectSwitcher'
import { RecentBranches } from './RecentBranches'
import { SchemaTableList } from './SchemaTableList'
import { SettingsNav } from './SettingsNav'
import { TaskList } from './TaskList'
import { TeamList } from './TeamList'

/** The one sidebar: project and Search on top, then what the current view lists. Overview
 * has no sidebar; App does not mount it there. */
export function Sidebar({ onCollapse }: { onCollapse(): void }) {
  const { view, dispatch } = useDomain()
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

      {view === 'terminal' && (
        <>
          <ConnectedList />
          <RecentBranches />
        </>
      )}
      {view === 'tasks' && <TaskList />}
      {view === 'team' && <TeamList />}
      {view === 'database' && <SchemaTableList />}
      {view === 'settings' && <SettingsNav />}
    </aside>
  )
}

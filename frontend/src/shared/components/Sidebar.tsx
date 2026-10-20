import { useDomain } from '../../store/workspace'
import { ConnectedList } from './ConnectedList'
import { ProjectSwitcher } from './ProjectSwitcher'
import { RecentBranches } from './RecentBranches'
import { ReviewList } from './ReviewList'
import { SchemaTableList } from './SchemaTableList'
import { SettingsNav } from './SettingsNav'
import { TaskList } from './TaskList'
import { TeamList } from './TeamList'
import { Button } from './Button'

/** The one sidebar: project and Search on top, then what the current view lists. Overview
 * has no sidebar; App does not mount it there. */
export function Sidebar({ onCollapse }: { onCollapse(): void }) {
  const { view, dispatch } = useDomain()
  return (
    <aside className="sidebar" data-view={view}>
      <div className="sidebar-head">
        <ProjectSwitcher />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          iconOnly
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          onClick={onCollapse}
          icon={
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M10 4l-4 4 4 4" />
            </svg>
          }
        />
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
      {view === 'reviews' && <ReviewList />}
      {view === 'team' && <TeamList />}
      {view === 'database' && <SchemaTableList />}
      {view === 'settings' && <SettingsNav />}
    </aside>
  )
}

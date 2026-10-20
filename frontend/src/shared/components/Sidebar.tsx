import { useDomain } from '../../store/workspace'
import { ConnectedList } from './ConnectedList'
import { ProjectSwitcher } from './ProjectSwitcher'
import { RecentBranches } from './RecentBranches'
import { ReviewList } from './ReviewList'
import { SchemaTableList } from './SchemaTableList'
import { SettingsNav } from './SettingsNav'
import { TaskList } from './TaskList'
import { TeamList } from './TeamList'
import { icons } from './ui'
import { Button } from './Button'

/** The one sidebar: project and Search on top, then what the current view lists. Overview
 * has no sidebar; App does not mount it there. */
export function Sidebar({ onCollapse }: { onCollapse(): void }) {
  const { view, dispatch } = useDomain()
  return (
    <aside className="sidebar" data-view={view}>
      <div className="sidebar-head">
        <ProjectSwitcher />
        <Button variant="ghost" size="sm" iconOnly aria-label="Search" title="Search ⌘K" icon={icons.search} onClick={() => dispatch({ type: 'set-palette', open: true })} />
        <Button variant="ghost" size="sm" iconOnly aria-label="Collapse sidebar" title="Collapse sidebar" icon={icons.sidebarLeft} onClick={onCollapse} />
      </div>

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

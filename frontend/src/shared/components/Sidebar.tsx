import { useWorktrees } from '../../store/worktrees'
import { WorktreeList } from './WorktreeList'
import { isWorking } from '../../lib/worktrees'
import { useDomain } from '../../store/workspace'
import { useTerminal, terminal } from '../../store/terminal'
import { SideSection } from './SideSection'
import { displayName } from '../../lib/names'
import { ProjectSwitcher } from './ProjectSwitcher'
import { RecentBranches } from './RecentBranches'
import { ReviewList } from './ReviewList'
import { SchemaTableList } from './SchemaTableList'
import { SettingsNav } from './SettingsNav'
import { TaskNav } from './TaskNav'
import { TeamList } from './TeamList'
import { icons } from './ui'
import { Button } from './Button'

/** The one sidebar: project and Search on top, then what the current view lists. Overview
 * has no sidebar; App does not mount it there. */
export function Sidebar() {
  const { view, dispatch, workspace, openMember } = useDomain()
  const tabs = useTerminal((state) => state.tabs)
  const hasClone = useWorktrees().length > 0
  const working = workspace.members.filter(isWorking)
  return (
    <aside className="sidebar" data-view={view}>
      <div className="sidebar-head">
        <ProjectSwitcher />
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label="Search"
          title="Search ⌘K"
          icon={icons.search}
          onClick={() => dispatch({ type: 'set-palette', open: true })}
        />
      </div>

      {view === 'terminal' && (
        <>
          {hasClone && <WorktreeList />}
          {!hasClone && tabs.length > 0 && <SideSection id="desk-terminals" title="Terminals">
            {tabs.map((tab) => (
              <button key={tab.id} className="row" onClick={() => terminal.select(tab.id)}>
                {icons.terminal}
                <span className="side-row-label">{tab.name}</span>
              </button>
            ))}
          </SideSection>}
          {working.length > 0 && <SideSection id="desk-working" title="Working now">
            {working.map((member) => (
              <button key={member.id} className="row" onClick={() => openMember(member.id)}>
                <i className="dot live" />
                <span className="side-row-label">{displayName(member)}</span>
              </button>
            ))}
          </SideSection>}
          <RecentBranches />
        </>
      )}
      {view === 'tasks' && <TaskNav />}
      {view === 'reviews' && <ReviewList />}
      {view === 'team' && <TeamList />}
      {view === 'database' && <SchemaTableList />}
      {view === 'settings' && <SettingsNav />}
    </aside>
  )
}

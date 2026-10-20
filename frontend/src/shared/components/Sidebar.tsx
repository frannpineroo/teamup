import { useDomain } from '../../store/workspace'
import { useTerminal, terminal } from '../../store/terminal'
import { SideSection } from './SideSection'
import { displayName } from '../../lib/names'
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
  const { view, dispatch, workspace, openMember } = useDomain()
  const tabs = useTerminal((state) => state.tabs)
  return (
    <aside className="sidebar" data-view={view}>
      <div className="sidebar-head">
        <ProjectSwitcher />
        <Button variant="ghost" size="sm" iconOnly aria-label="Search" title="Search ⌘K" icon={icons.search} onClick={() => dispatch({ type: 'set-palette', open: true })} />
        <Button variant="ghost" size="sm" iconOnly aria-label="Collapse sidebar" title="Collapse sidebar" icon={icons.sidebarLeft} onClick={onCollapse} />
      </div>

      {view === 'terminal' && (
        <>
          <SideSection id="desk-terminals" title="Terminals">
            {tabs.map((tab) => <button key={tab.id} className="row" onClick={() => terminal.select(tab.id)}>{icons.terminal}{tab.name}</button>)}
          </SideSection>
          <SideSection id="desk-working" title="Working now">
            {workspace.members.filter((member) => member.state === 'working').map((member) => <button key={member.id} className="row" onClick={() => openMember(member.id)}><i className="dot live" />{displayName(member)}</button>)}
          </SideSection>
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

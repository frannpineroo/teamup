import { useUnseenInWorkspace } from '../../store/assignments'
import { useTerminal } from '../../store/terminal'
import { useDomain, useUi } from '../../store/workspace'
import { icons, UnreadBadge } from './ui'
import { ProfileMenu } from './ProfileMenu'
import { needsReviewCount } from '../../store/selectors'
import type { View } from '../../types'

const VIEWS: { id: Exclude<View, 'settings'>; label: string; icon: keyof typeof icons }[] = [
  { id: 'terminal', label: 'Desk', icon: 'desk' },
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'tasks', label: 'Tasks', icon: 'tasks' },
  { id: 'reviews', label: 'Reviews', icon: 'review' },
  { id: 'team', label: 'Team', icon: 'team' },
  { id: 'database', label: 'Database', icon: 'database' },
]

/** The icon rail: views, then the right-panel toggle and Settings at the bottom. Clicking
 * the current view opens or closes the sidebar; with a file open it closes the file. */
export function Rail({ onToggleSidebar }: { onToggleSidebar(): void }) {
  const { view, openView, unread, workspace, currentUserId } = useDomain()
  const reviewCount = needsReviewCount(workspace.pullRequests, currentUserId)
  const { filePath } = useUi()
  const newTasks = useUnseenInWorkspace(workspace.id).size > 0
  const running = useTerminal((s) => s.tabs.length > 0)
  const item = (id: View, label: string, icon: keyof typeof icons) => (
    <button
      key={id}
      type="button"
      className={view === id ? 'on' : ''}
      aria-label={
        id === 'reviews' && reviewCount > 0 ? 'Reviews, needs your review' : id === 'tasks' && newTasks ? 'Tasks, assigned to you' : label
      }
      title={label}
      aria-current={view === id ? 'page' : undefined}
      // With a file open, the highlighted view sits under it: clicking brings the view back.
      onClick={() => (view === id && !filePath ? onToggleSidebar() : openView(id))}
    >
      {icons[icon]}
      {id === 'reviews' && reviewCount > 0 && <i className="rail-review" aria-hidden />}
      {id === 'tasks' && newTasks && <i className="rail-review" aria-hidden />}
      {id === 'team' && <UnreadBadge unread={unread.total} />}
      {id === 'terminal' && running && <i className="rail-live" aria-hidden />}
    </button>
  )
  return (
    <nav className="rail" aria-label="Views">
      {VIEWS.map((v) => item(v.id, v.label, v.icon))}
      <span className="rail-gap" />
      <ProfileMenu selected={view === 'settings'} onSettings={() => openView('settings')} />
    </nav>
  )
}

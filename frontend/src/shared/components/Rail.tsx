import { useTerminal } from '../../store/terminal'
import { useDomain } from '../../store/workspace'
import { icons, UnreadBadge } from './ui'
import type { View } from '../../types'

const VIEWS: { id: Exclude<View, 'settings'>; label: string; icon: keyof typeof icons }[] = [
  { id: 'terminal', label: 'Desk', icon: 'desk' },
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'tasks', label: 'Tasks', icon: 'tasks' },
  { id: 'project', label: 'Project', icon: 'project' },
  { id: 'team', label: 'Team', icon: 'team' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
]

/** The icon rail: every view, Settings at the bottom. */
export function Rail() {
  const { view, openView, unread } = useDomain()
  const running = useTerminal((s) => s.tabs.length > 0)
  const item = (id: View, label: string, icon: keyof typeof icons) => (
    <button
      key={id}
      type="button"
      className={view === id ? 'on' : ''}
      aria-label={label}
      title={label}
      aria-current={view === id ? 'page' : undefined}
      onClick={() => openView(id)}
    >
      {icons[icon]}
      {id === 'team' && <UnreadBadge unread={unread.total} />}
      {id === 'terminal' && running && <i className="rail-live" aria-hidden />}
    </button>
  )
  return (
    <nav className="rail" aria-label="Views">
      {VIEWS.map((v) => item(v.id, v.label, v.icon))}
      <span className="rail-gap" />
      {item('settings', 'Settings', 'settings')}
    </nav>
  )
}

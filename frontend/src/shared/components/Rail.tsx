import { useTerminal } from '../../store/terminal'
import { useDomain, useUi } from '../../store/workspace'
import { icons, UnreadBadge } from './ui'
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
export function Rail({
  onToggleSidebar,
  panelOpen,
  onTogglePanel,
}: {
  onToggleSidebar(): void
  panelOpen: boolean
  onTogglePanel(): void
}) {
  const { view, openView, unread } = useDomain()
  const { filePath } = useUi()
  const running = useTerminal((s) => s.tabs.length > 0)
  const item = (id: View, label: string, icon: keyof typeof icons) => (
    <button
      key={id}
      type="button"
      className={view === id ? 'on' : ''}
      aria-label={label}
      title={label}
      aria-current={view === id ? 'page' : undefined}
      // With a file open, the highlighted view sits under it: clicking brings the view back.
      onClick={() => (view === id && !filePath ? onToggleSidebar() : openView(id))}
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
      <button type="button" className={panelOpen ? 'on' : ''} aria-label="Panel" title="Panel" aria-pressed={panelOpen} onClick={onTogglePanel}>
        {icons.panel}
      </button>
      {item('settings', 'Settings', 'settings')}
    </nav>
  )
}

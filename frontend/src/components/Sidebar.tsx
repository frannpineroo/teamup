import { terminal } from '../store/terminal'
import { ProjectSwitcher } from './ProjectSwitcher'
import { useDomain } from '../store/workspace'
import { icons, UnreadBadge } from './ui'
import type { View } from '../types'

// Settings is reached from the project switcher, not the nav.
const NAV: { id: Exclude<View, 'settings'>; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'project', label: 'Project' },
  { id: 'team', label: 'Team' },
  { id: 'activity', label: 'Activity' },
]

export function Sidebar() {
  const { view, openView, openPr, workspace, toast, dispatch, unread } = useDomain()

  return (
    <aside className="sidebar">
      <ProjectSwitcher />
      <nav className="nav">
        {NAV.map((item) => (
          <button
            key={item.id}
            className={view === item.id ? 'on' : ''}
            onClick={() => openView(item.id)}
            aria-label={item.label}
            aria-current={view === item.id ? 'page' : undefined}
            title={item.label}
            type="button"
          >
            {icons[item.id]}
            <span className="nav-label">{item.label}</span>
            {item.id === 'team' && <UnreadBadge unread={unread.total} />}
          </button>
        ))}
      </nav>

      <button className="side-terminal" type="button" onClick={() => terminal.toggle()} aria-label="Terminal" title="Terminal (Ctrl+`)">
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M3 4l4 4-4 4M8 12h5" />
        </svg>
        <span className="nav-label">Terminal</span>
      </button>

      <div className="side-block">
        <h2>{workspace.repo.replace('github.com/', '')}</h2>
        <button className="side-link" type="button" onClick={() => openView('project')}>
          <b>{workspace.branch}</b>
          <span className="mute">repo</span>
        </button>
        {workspace.pullRequests
          .filter((pr) => pr.state !== 'merged')
          .map((pr) => (
            <button key={pr.number} className="side-link" type="button" onClick={() => openPr(pr.number)}>
              <span>
                <b>PR #{pr.number}</b>
                <span className="mute"> {pr.state}</span>
              </span>
            </button>
          ))}
      </div>

      <div className="side-block">
        <h2>Connected</h2>
        {workspace.integrations.map((item) => (
          <button
            key={item.id}
            className="side-link"
            type="button"
            onClick={() => {
              if (item.id === 'github') openView('project')
              else if (item.id === 'linear') openView('tasks')
              else if (item.id === 'slack') {
                dispatch({ type: 'set-view', view: 'overview' })
                dispatch({ type: 'focus-composer' })
              } else if (item.id === 'codex') {
                const qa = workspace.members.find((m) => m.provider === 'Codex')
                if (qa) dispatch({ type: 'open-member', id: qa.id })
              } else if (item.id === 'claude') {
                const claude = workspace.members.find((m) => m.provider === 'Claude' && m.state === 'working')
                if (claude) dispatch({ type: 'open-member', id: claude.id })
              } else {
                toast(`${item.name} stays in this project`)
              }
            }}
          >
            <b>{item.name}</b>
            <span className="mute">{item.detail}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}

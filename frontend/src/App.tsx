import { memo, useState } from 'react'
import type { ConnectionStatus } from './client/types'
import { ContextPanel } from './components/ContextPanel'
import { Overlays } from './components/Overlays'
import { Sidebar } from './components/Sidebar'
import { TerminalPanel } from './components/TerminalPanel'
import { displayName } from './lib/names'
import { loadPanelOpen, savePanelOpen } from './lib/panelPref'
import { useTerminal } from './store/terminal'
import { useDomain, useUi } from './store/workspace'
import { Activity } from './views/Activity'
import { Overview } from './views/Overview'
import { Project } from './views/Project'
import { Settings } from './views/Settings'
import { Tasks } from './views/Tasks'
import { Team } from './views/Team'

const CONNECTION_LABEL: Record<ConnectionStatus, string> = {
  live: 'Live',
  offline: 'Offline',
  connecting: 'Reconnecting',
  error: 'Error',
  syncing: 'Syncing',
}

// Keep the exported functions callable for 7.6/7.7 probes (`Sidebar()`, `Overview()`,
// `ContextPanel()`). Wrap at App so a presence-driven App re-render does not mint new host
// element identities.
const MemoSidebar = memo(Sidebar)
const MemoOverview = memo(Overview)
const MemoContextPanel = memo(ContextPanel)
const MemoTasks = memo(Tasks)
const MemoProject = memo(Project)
const MemoTeam = memo(Team)
const MemoActivity = memo(Activity)
const MemoSettings = memo(Settings)
const MemoOverlays = memo(Overlays)
const MemoTerminalPanel = memo(TerminalPanel)

export default function App() {
  const { view, workspace, channels, openView, currentUser, dispatch, connection } = useDomain()
  const { focus, taskId, filePath } = useUi()
  const [panelOpen, setPanelOpen] = useState(loadPanelOpen)
  const maximized = useTerminal((s) => s.mode === 'maximized')
  const togglePanel = () => {
    setPanelOpen(!panelOpen)
    savePanelOpen(!panelOpen)
  }
  const task = taskId ? workspace.tasks.find((t) => t.id === taskId) : undefined
  const focusedChannel = focus.type === 'channel' ? channels.find((c) => c.id === focus.id) : undefined
  const focusedMember = focus.type === 'member' ? workspace.members.find((m) => m.id === focus.id) : undefined
  const crumb =
    focus.type === 'task'
      ? task?.title
      : focus.type === 'file'
        ? filePath?.split('/').pop()
        : focusedChannel
          ? focusedChannel.title
          : focusedMember
          ? displayName(focusedMember)
          : focus.type === 'pr'
            ? `PR #${focus.number}`
            : null

  return (
    <div className="app">
      <header className="titlebar">
        <div className="brand">
          <span className="lights" aria-hidden>
            <i />
            <i />
            <i />
          </span>
          <strong>teamup</strong>
        </div>
        <nav className="crumbs">
          <button type="button" onClick={() => openView('overview')}>
            {workspace.name}
          </button>
          {view !== 'overview' && (
            <>
              <span className="sep">/</span>
              <button type="button" className={crumb ? '' : 'here'} onClick={() => openView(view)}>
                {label(view)}
              </button>
            </>
          )}
          {crumb && (
            <>
              <span className="sep">/</span>
              <span className="here">{crumb}</span>
            </>
          )}
        </nav>
        <div className="title-actions">
          <span
            className={`connection-chip connection-chip-${connection}`}
            data-testid="connection"
            data-status={connection}
          >
            <i className="connection-dot" aria-hidden />
            {CONNECTION_LABEL[connection]}
          </span>
          <button
            className="icon-btn"
            type="button"
            aria-label="Toggle side panel"
            aria-pressed={panelOpen}
            onClick={togglePanel}
          >
            <svg viewBox="0 0 16 16" aria-hidden>
              <rect x="2" y="3" width="12" height="10" rx="1.5" />
              <path d="M10 3v10" />
            </svg>
          </button>
          <button
            className="kbd-btn"
            type="button"
            onClick={() => dispatch({ type: 'set-palette', open: true })}
          >
            Search
            <span className="kbd">⌘K</span>
          </button>
          <div className="me">
            <span className="av">{currentUser.initials}</span>
            {currentUser.name}
          </div>
        </div>
      </header>
      <div className={panelOpen && !maximized ? 'body' : 'body no-panel'}>
        <MemoSidebar />
        <div className="work">
          <main className="main" data-scroll-root hidden={maximized}>
            {view === 'overview' && <MemoOverview />}
            {view === 'tasks' && <MemoTasks />}
            {view === 'project' && <MemoProject />}
            {view === 'team' && <MemoTeam />}
            {view === 'activity' && <MemoActivity />}
            {view === 'settings' && <MemoSettings />}
          </main>
          <MemoTerminalPanel />
        </div>
        {panelOpen && !maximized && <MemoContextPanel />}
      </div>
      <MemoOverlays />
    </div>
  )
}

function label(view: string) {
  if (view === 'tasks') return 'Tasks'
  if (view === 'project') return 'Project'
  if (view === 'team') return 'Team'
  if (view === 'activity') return 'Activity'
  if (view === 'settings') return 'Settings'
  return 'Overview'
}

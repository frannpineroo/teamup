import { memo, useCallback, useEffect, useRef, useState } from 'react'
import type { ConnectionStatus } from './client/types'
import { RightPanel } from './shared/components/RightPanel'
import { Overlays } from './shared/components/Overlays'
import { Rail } from './shared/components/Rail'
import { Sidebar } from './shared/components/Sidebar'
import { displayName } from './lib/names'
import { loadPanelOpen, savePanelOpen } from './lib/panelPref'
import { loadSidebarOpen, saveSidebarOpen } from './lib/sidebarPref'
import { useTerminal } from './store/terminal'
import type { View } from './types'
import { useDomain, useUi } from './store/workspace'
import { Activity } from './views/Activity'
import { Desk } from './views/Desk'
import { FileView } from './views/FileView'
import { Overview } from './views/Overview'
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
const MemoRightPanel = memo(RightPanel)
const MemoTasks = memo(Tasks)
const MemoTeam = memo(Team)
const MemoActivity = memo(Activity)
const MemoSettings = memo(Settings)
const MemoOverlays = memo(Overlays)
const MemoRail = memo(Rail)
const MemoDesk = memo(Desk)

export default function App() {
  const { view, workspace, channels, openView, connection } = useDomain()
  const { focus, taskId, filePath } = useUi()
  const [panelOpen, setPanelOpen] = useState(loadPanelOpen)
  const [sidebarOpen, setSidebarOpen] = useState(loadSidebarOpen)
  const setSidebar = useCallback((open: boolean) => {
    setSidebarOpen(open)
    saveSidebarOpen(open)
  }, [])
  const collapseSidebar = useCallback(() => setSidebar(false), [setSidebar])
  const layout = useTerminal((s) => s.layout)
  const reveal = useTerminal((s) => s.reveal)
  const activeTitle = useTerminal((s) => s.tabs.find((t) => t.id === s.activeId)?.name ?? null)
  const viewRef = useRef(view)
  viewRef.current = view
  const previous = useRef<View>('overview')
  useEffect(() => {
    if (view !== 'terminal') previous.current = view
  }, [view])
  // Opening or picking a terminal anywhere brings Desk up.
  useEffect(() => {
    if (reveal > 0) openView('terminal')
  }, [reveal, openView])
  // Ctrl+`: Desk, and back to where you were.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey && e.key === '`')) return
      e.preventDefault()
      openView(viewRef.current === 'terminal' ? previous.current : 'terminal')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openView])
  const togglePanel = () => {
    setPanelOpen(!panelOpen)
    savePanelOpen(!panelOpen)
  }
  const task = taskId ? workspace.tasks.find((t) => t.id === taskId) : undefined
  const focusedChannel = focus.type === 'channel' ? channels.find((c) => c.id === focus.id) : undefined
  const focusedMember = focus.type === 'member' ? workspace.members.find((m) => m.id === focus.id) : undefined
  const crumb =
    view === 'terminal'
      ? activeTitle
      : focus.type === 'task'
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
          {!sidebarOpen && (
            <button className="icon-btn" type="button" aria-label="Expand sidebar" title="Expand sidebar" onClick={() => setSidebar(true)}>
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M6 4l4 4-4 4" />
              </svg>
            </button>
          )}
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
          <i
            className={`connection-dot connection-${connection}`}
            data-testid="connection"
            data-status={connection}
            role="img"
            aria-label={CONNECTION_LABEL[connection]}
            title={CONNECTION_LABEL[connection]}
          />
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
        </div>
      </header>
      <div className={['body', sidebarOpen ? '' : 'no-sidebar', panelOpen ? '' : 'no-panel'].filter(Boolean).join(' ')}>
        <MemoRail />
        {sidebarOpen && <MemoSidebar onCollapse={collapseSidebar} />}
        <main className="main" data-scroll-root>
            <MemoDesk visible={view === 'terminal' && !filePath} layout={layout} />
            {filePath ? (
              <FileView />
            ) : (
              <>
                {view === 'overview' && <MemoOverview />}
                {view === 'tasks' && <MemoTasks />}
                {view === 'team' && <MemoTeam />}
                {view === 'activity' && <MemoActivity />}
                {view === 'settings' && <MemoSettings />}
              </>
            )}
        </main>
        {panelOpen && <MemoRightPanel />}
      </div>
      <MemoOverlays />
    </div>
  )
}

function label(view: string) {
  if (view === 'terminal') return 'Desk'
  if (view === 'tasks') return 'Tasks'
  if (view === 'team') return 'Team'
  if (view === 'activity') return 'Activity'
  if (view === 'settings') return 'Settings'
  return 'Overview'
}

import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { fitPanes, loadPaneWidth, savePaneWidth } from './lib/paneSizes'
import { ResizeHandle } from './shared/components/ResizeHandle'
import { loadPanelOpen, savePanelOpen } from './lib/panelPref'
import { loadSidebarOpen, saveSidebarOpen } from './lib/sidebarPref'
import { useShortcuts } from './lib/shortcuts'
import { ConnectionNotice } from './shared/components/ConnectionNotice'
import { Alerts } from './shared/components/Alerts'
import { Notifications } from './shared/components/Notifications'
import { Overlays } from './shared/components/Overlays'
import { TitleBar } from './shared/components/TitleBar'
import { Rail } from './shared/components/Rail'
import { RightPanel } from './shared/components/RightPanel'
import { Sidebar } from './shared/components/Sidebar'
import { useTerminal } from './store/terminal'
import type { View } from './types'
import { useDomain, useUi } from './store/workspace'
import { Database } from './views/Database'
import { Desk } from './views/Desk'
import { FileView } from './views/FileView'
import { Overview } from './views/Overview'
import { Reviews } from './views/Reviews'
import { Settings } from './views/Settings'
import { Tasks } from './views/Tasks'
import { Team } from './views/Team'

// Keep the exported functions callable for 7.6/7.7 probes (`Sidebar()`, `Overview()`).
// Wrap at App so a presence-driven App re-render does not mint new host element identities.
const MemoSidebar = memo(Sidebar)
const MemoOverview = memo(Overview)
const MemoRightPanel = memo(RightPanel)
const MemoTasks = memo(Tasks)
const MemoReviews = memo(Reviews)
const MemoTeam = memo(Team)
const MemoDatabase = memo(Database)
const MemoSettings = memo(Settings)
const MemoOverlays = memo(Overlays)
const MemoRail = memo(Rail)
const MemoDesk = memo(Desk)
const MemoNotifications = memo(Notifications)

export default function App() {
  const { view, openView } = useDomain()
  const { filePath, paletteOpen, finderOpen } = useUi()
  const [panelOpen, setPanelOpen] = useState(loadPanelOpen)
  const [sidebarOpen, setSidebarOpen] = useState(loadSidebarOpen)
  const [sidebarWidth, setSidebarWidth] = useState(() => loadPaneWidth('sidebar'))
  const [panelWidth, setPanelWidth] = useState(() => loadPaneWidth('panel'))
  const [windowWidth, setWindowWidth] = useState(window.innerWidth)
  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const sidebarRef = useRef(sidebarOpen)
  sidebarRef.current = sidebarOpen
  const panelRef = useRef(panelOpen)
  panelRef.current = panelOpen
  const setSidebar = useCallback((open: boolean) => {
    setSidebarOpen(open)
    saveSidebarOpen(open)
  }, [])
  const toggleSidebar = useCallback(() => setSidebar(!sidebarRef.current), [setSidebar])
  const togglePanel = useCallback(() => {
    setPanelOpen(!panelRef.current)
    savePanelOpen(!panelRef.current)
  }, [])
  useShortcuts((shortcut) => {
    if (shortcut.id === 'toggle-sidebar') toggleSidebar()
    if (shortcut.id === 'toggle-panel') togglePanel()
  })
  const reveal = useTerminal((s) => s.reveal)
  const viewRef = useRef(view)
  viewRef.current = view
  const fileRef = useRef(filePath)
  fileRef.current = filePath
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
      openView(viewRef.current === 'terminal' && !fileRef.current ? previous.current : 'terminal')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openView])

  // Overview spans the whole width; every other view lists its items in the sidebar.
  const showSidebar = sidebarOpen && view !== 'overview'

  const fitted = fitPanes(windowWidth, 56, showSidebar ? sidebarWidth : null, panelOpen ? panelWidth : null)
  const columns = [
    '56px',
    fitted.sidebar === null ? '' : `${fitted.sidebar}px`,
    'minmax(420px, 1fr)',
    fitted.panel === null ? '' : `${fitted.panel}px`,
  ].filter(Boolean).join(' ')

  return (
    <div className="app">
      <TitleBar sidebarOpen={sidebarOpen} onToggleSidebar={toggleSidebar} panelOpen={panelOpen} onTogglePanel={togglePanel} />
      <div style={{ gridTemplateColumns: columns }} className={['body', fitted.sidebar !== null ? '' : 'no-sidebar', fitted.panel !== null ? '' : 'no-panel'].filter(Boolean).join(' ')}>
        <MemoRail onToggleSidebar={toggleSidebar} />
        {fitted.sidebar !== null && (
          <div className="pane sidebar-pane">
            <MemoSidebar />
            <ResizeHandle
              pane="sidebar"
              side="right"
              label="Resize sidebar"
              width={fitted.sidebar!}
              onWidth={(px) => {
                setSidebarWidth(px)
                savePaneWidth('sidebar', px)
              }}
            />
          </div>
        )}
        <main className="main" data-scroll-root>
          <MemoDesk keys={!paletteOpen && !finderOpen} empty="project" visible={view === 'terminal' && !filePath} />
          {filePath ? (
            <FileView />
          ) : (
            <>
              {view === 'overview' && <MemoOverview />}
              {view === 'tasks' && <MemoTasks />}
              {view === 'reviews' && <MemoReviews />}
              {view === 'team' && <MemoTeam />}
              {view === 'database' && <MemoDatabase />}
              {view === 'settings' && <MemoSettings />}
            </>
          )}
        </main>
        {fitted.panel !== null && (
          <div className="pane panel-pane">
            <ResizeHandle
              pane="panel"
              side="left"
              label="Resize panel"
              width={fitted.panel!}
              onWidth={(px) => {
                setPanelWidth(px)
                savePaneWidth('panel', px)
              }}
            />
            <MemoRightPanel />
          </div>
        )}
      </div>
      <ConnectionNotice />
      <div className="notification-stack">
        <Alerts />
        <MemoNotifications />
      </div>
      <MemoOverlays />
    </div>
  )
}

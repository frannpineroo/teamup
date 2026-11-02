import App from './App'
import { useAlertsRunning } from './shared/components/Alerts'
import { useSession } from './store/session'
import { WorkspaceProvider } from './store/workspace'
import { Home } from './views/Home'

/** Home, or the open project with its own WorkspaceProvider (keyed, so nothing leaks between projects). */
export function Root() {
  const { screen, lost } = useSession()
  useAlertsRunning()
  if (screen.kind === 'home') return <Home />
  return (
    <WorkspaceProvider key={screen.id} workspaceId={screen.id} onLost={() => lost(screen.id)}>
      <App />
    </WorkspaceProvider>
  )
}

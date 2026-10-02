import { Start } from '../components/Start'
import { TerminalPanel } from '../components/TerminalPanel'

/** Home: what opens with no project, like VS Code's welcome page. */
export function Home() {
  return (
    <div className="home">
      <Start />
      <TerminalPanel />
    </div>
  )
}

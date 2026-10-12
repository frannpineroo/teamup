import { useDomain } from '../../store/workspace'
import { useTerminal } from '../../store/terminal'
import { ProjectSwitcher } from './ProjectSwitcher'
import { SideSection } from './SideSection'
import { TerminalSection } from './TerminalSection'

/** The left panel next to the rail: project, Search, and collapsible sections. */
export function Sidebar({ onCollapse }: { onCollapse(): void }) {
  const { openView, openPr, workspace, toast, dispatch } = useDomain()
  const layout = useTerminal((s) => s.layout)

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <ProjectSwitcher />
        <button type="button" className="icon-btn" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={onCollapse}>
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M10 4l-4 4 4 4" />
          </svg>
        </button>
      </div>

      <button type="button" className="side-search" onClick={() => dispatch({ type: 'set-palette', open: true })}>
        Search
        <span className="kbd">⌘K</span>
      </button>

      {layout === 'sidebar' && <TerminalSection />}

      <SideSection id="repository" title="Repository">
        <p className="side-empty">{workspace.repo.replace('github.com/', '')}</p>
        <div className="side-row">
          <button className="side-row-main" type="button" onClick={() => openView('project')}>
            <b>{workspace.branch}</b>
            <span className="mute">repo</span>
          </button>
        </div>
        {workspace.pullRequests
          .filter((pr) => pr.state !== 'merged')
          .map((pr) => (
            <div key={pr.number} className="side-row">
              <button className="side-row-main" type="button" onClick={() => openPr(pr.number)}>
                <b>PR #{pr.number}</b>
                <span className="mute">{pr.state}</span>
              </button>
            </div>
          ))}
      </SideSection>

      <SideSection id="connected" title="Connected" defaultOpen={false}>
        {workspace.integrations.map((item) => (
          <button
            key={item.id}
            className="side-row-main"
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
      </SideSection>
    </aside>
  )
}

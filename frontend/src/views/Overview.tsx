import { isOnline } from '../lib/privacy'
import { overviewSections } from '../lib/overview'
import { useDomain } from '../store/workspace'
import { TaskRow } from '../shared/components/TaskRow'
import { TeamWorktrees } from '../shared/components/TeamWorktrees'
import { TeamSummary } from '../shared/components/TeamSummary'
import type { Task } from '../types'

/** Overview: what I have, what is due and what is moving, as task rows. */
export function Overview() {
  const { workspace, currentUserId, openTask } = useDomain()
  const { mine, dueSoon, inMotion } = overviewSections(workspace.tasks, currentUserId)
  const online = workspace.members.filter((m) => isOnline(m.state)).length
  const section = (title: string, rows: Task[], empty: string) => (
    <section className="overview-section">
      <h2 className="section-head">{title}</h2>
      {rows.length === 0 && <div className="empty">{empty}</div>}
      {rows.map((t) => (
        <TaskRow key={t.id} task={t} onOpen={openTask} />
      ))}
    </section>
  )
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{workspace.name}</h1>
          <p>
            {online} online · {inMotion.length} in motion · {workspace.branch}
          </p>
        </div>
      </div>
      <TeamSummary workspaceId={workspace.id} />
      <TeamWorktrees />
      {section('My tasks', mine, 'No open tasks assigned to you.')}
      {section('Due soon', dueSoon, 'Nothing due this week.')}
      {section('In motion', inMotion, 'No tasks in motion.')}
    </div>
  )
}

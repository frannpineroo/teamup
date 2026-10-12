import { isOnline } from '../lib/privacy'
import { displayName } from '../lib/names'
import { useDomain } from '../store/workspace'
import { Bar, Presence } from '../shared/components/ui'

export function Overview() {
  const { workspace, index, openTask, openMember } = useDomain()
  const moving = workspace.tasks.filter((t) => t.status === 'in_progress' || t.status === 'review')
  const online = workspace.members.filter((m) => isOnline(m.state))
  const onlineNow = [...online.filter((m) => m.kind === 'human'), ...online.filter((m) => m.kind === 'agent')]

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{workspace.name}</h1>
          <p>
            {online.length} online · {moving.length} tasks in motion
          </p>
        </div>
        <span className="mute">{workspace.branch}</span>
      </div>

      <section className="online">
        <h2>Online now</h2>
        {onlineNow.length === 0 && <div className="empty">Nobody online.</div>}
        <div className="online-grid">
          {onlineNow.map((member) => {
            const task = member.currentTaskId
              ? index.tasksById.get(member.currentTaskId)
              : undefined
            return (
              <button
                key={member.id}
                className="online-card"
                type="button"
                onClick={() => openMember(member.id)}
              >
                <Presence member={member} />
                <div>
                  <b>{displayName(member)}</b>
                  <div className="mute">{member.activity}</div>
                  {task && <div className="now-task">{task.title}</div>}
                </div>
              </button>
            )
          })}
        </div>
      </section>

      <section className="motion">
        <h2>In motion</h2>
        {moving.length === 0 && <div className="empty">No tasks in motion.</div>}
        {moving.map((task) => (
          <button key={task.id} className="task-row" type="button" onClick={() => openTask(task.id)}>
            <div>
              <div className="t-title">{task.title}</div>
              <div className="t-meta">
                {task.participantIds.map((id) => index.membersById.get(id)?.name).join(' · ')}
                {task.pr ? ` · PR #${task.pr.number}` : null}
              </div>
            </div>
            <Bar value={task.progress} />
            <span className="mute">{task.progress}%</span>
          </button>
        ))}
      </section>
    </div>
  )
}

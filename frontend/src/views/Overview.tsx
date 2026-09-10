import { isOnline, isWorkEvent } from '../lib/privacy'
import { displayName, relativeTime } from '../lib/names'
import { useWorkspace } from '../store/workspace'
import { Bar, Presence } from '../components/ui'

export function Overview() {
  const { workspace, openTask, openMember } = useWorkspace()
  const moving = workspace.tasks.filter((t) => t.status === 'in_progress' || t.status === 'review')
  const people = workspace.members.filter((m) => m.kind === 'human')
  const agents = workspace.members.filter((m) => m.kind === 'agent')
  const liveCount = workspace.members.filter((m) => isOnline(m.state)).length
  const events = workspace.events.filter(isWorkEvent)

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{workspace.name}</h1>
          <p>
            {liveCount} online · {moving.length} tasks in motion
          </p>
        </div>
        <span className="mute">{workspace.branch}</span>
      </div>

      <section className="online">
        <h2>Online now</h2>
        <div className="online-grid">
          {[...people, ...agents].map((member) => {
            const task = member.currentTaskId
              ? workspace.tasks.find((t) => t.id === member.currentTaskId)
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
        {moving.map((task) => (
          <button key={task.id} className="task-row" type="button" onClick={() => openTask(task.id)}>
            <div>
              <div className="t-title">{task.title}</div>
              <div className="t-meta">
                {task.participantIds.map((id) => workspace.members.find((m) => m.id === id)?.name).join(' · ')}
                {task.pr ? ` · PR #${task.pr.number}` : null}
              </div>
            </div>
            <Bar value={task.progress} />
            <span className="mute">{task.progress}%</span>
          </button>
        ))}
      </section>

      <section className="live">
        <h2>Live activity</h2>
        {events.slice(0, 8).map((event) => {
          const actor = workspace.members.find((m) => m.id === event.actorId)
          return (
            <button
              key={event.id}
              className="live-item"
              type="button"
              onClick={() => {
                if (event.taskId) openTask(event.taskId)
                else if (actor) openMember(actor.id)
              }}
            >
              {actor ? <Presence member={actor} /> : <i className="dot" />}
              <div className="who">
                <b>{actor ? displayName(actor) : event.actorId}</b>
                <span>{event.text}</span>
              </div>
              <span className="mute">{relativeTime(event.at)}</span>
            </button>
          )
        })}
      </section>
    </div>
  )
}

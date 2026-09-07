import { displayName, relativeTime } from '../lib/names'
import { useWorkspace } from '../store/workspace'
import { Bar, Presence } from '../components/ui'

export function Overview() {
  const { workspace, openTask, openMember } = useWorkspace()
  const moving = workspace.tasks.filter((t) => t.status === 'in_progress' || t.status === 'review')

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{workspace.name}</h1>
          <p>What’s happening right now.</p>
        </div>
        <span className="mute">{workspace.branch}</span>
      </div>

      <section className="live">
        <h2>Live activity</h2>
        {workspace.events.slice(0, 8).map((event) => {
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
    </div>
  )
}

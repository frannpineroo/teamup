import { isWorkEvent } from '../lib/privacy'
import { displayName, relativeTime } from '../lib/names'
import { useWorkspace } from '../store/workspace'
import { Presence } from '../components/ui'

export function Activity() {
  const { workspace, openTask, openFile, openMember } = useWorkspace()
  const events = workspace.events.filter(isWorkEvent)

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <p>Everyone working in this project, in order.</p>
        </div>
      </div>
      <section className="live">
        {events.map((event) => {
          const actor = workspace.members.find((m) => m.id === event.actorId)
          return (
            <button
              key={event.id}
              className="live-item"
              type="button"
              onClick={() => {
                if (event.file) openFile(event.file)
                else if (event.taskId) openTask(event.taskId)
                else if (actor) openMember(actor.id)
              }}
            >
              {actor ? <Presence member={actor} /> : <i className="dot" />}
              <div className="who">
                <b>{actor ? displayName(actor) : event.actorId}</b>
                <span>{event.text}</span>
                {event.file &&
                  !event.text.includes(event.file.split('/').pop() ?? '') && (
                    <span className="mute">{event.file.split('/').pop()}</span>
                  )}
              </div>
              <span className="mute">{relativeTime(event.at)}</span>
            </button>
          )
        })}
      </section>
    </div>
  )
}

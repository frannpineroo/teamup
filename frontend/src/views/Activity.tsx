import { memo } from 'react'
import { isWorkEvent } from '../lib/privacy'
import { displayName, relativeTime } from '../lib/names'
import { useDomain } from '../store/workspace'
import { Presence } from '../components/ui'
import type { ActivityEvent, Member } from '../types'

const ActivityRow = memo(function ActivityRow({
  event,
  actor,
  openFile,
  openTask,
  openMember,
}: {
  event: ActivityEvent
  actor: Member | undefined
  openFile: (path: string) => void
  openTask: (id: string) => void
  openMember: (id: string) => void
}) {
  return (
    <button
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
})

export function Activity() {
  const { workspace, openTask, openFile, openMember } = useDomain()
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
        {events.length === 0 && <div className="empty">No activity yet.</div>}
        {events.map((event) => (
          <ActivityRow
            key={event.id}
            event={event}
            actor={workspace.members.find((m) => m.id === event.actorId)}
            openFile={openFile}
            openTask={openTask}
            openMember={openMember}
          />
        ))}
      </section>
    </div>
  )
}

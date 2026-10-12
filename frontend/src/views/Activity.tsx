import { memo, useCallback, useMemo } from 'react'
import { isWorkEvent } from '../lib/privacy'
import { displayName, relativeTime } from '../lib/names'
import { useDomain } from '../store/workspace'
import { Presence } from '../shared/components/ui'
import { VirtualList } from '../shared/components/VirtualList'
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

const ROW_ESTIMATE = 44

export function Activity() {
  const { workspace, index, openTask, openFile, openMember } = useDomain()
  const events = useMemo(() => workspace.events.filter(isWorkEvent), [workspace.events])
  const getKey = useCallback((i: number) => events[i].id, [events])
  const estimateSize = useCallback(() => ROW_ESTIMATE, [])
  const renderRow = useCallback(
    (i: number) => (
      <ActivityRow
        event={events[i]}
        actor={index.membersById.get(events[i].actorId)}
        openFile={openFile}
        openTask={openTask}
        openMember={openMember}
      />
    ),
    [events, index, openFile, openTask, openMember],
  )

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
        <VirtualList count={events.length} getKey={getKey} estimateSize={estimateSize} renderRow={renderRow} />
      </section>
    </div>
  )
}

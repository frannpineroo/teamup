import { displayName } from '../../lib/names'
import { useDomain } from '../../store/workspace'
import type { Channel, Member } from '../../types'
import { Presence } from './ui'
import { Button } from './Button'

type Props = { member: Member } | { channel: Channel; onMembers?: () => void }

/** Team's one-line bar: the person (state and the task they work on) or the group. */
export function TeamHeader(props: Props) {
  const { index, openTask } = useDomain()
  if ('channel' in props) {
    const { channel, onMembers } = props
    const n = channel.participantIds.length
    return (
      <header className="team-head" role="banner" aria-label={channel.title}>
        <b># {channel.title}</b>{' '}
        <span className="mute">· {n === 1 ? '1 member' : `${n} members`}</span>
        {onMembers && (
          <Button type="button" onClick={onMembers}>
            Members
          </Button>
        )}
      </header>
    )
  }
  const { member } = props
  const task = member.currentTaskId ? index.tasksById.get(member.currentTaskId) : undefined
  return (
    <header className="team-head" role="banner" aria-label={displayName(member)}>
      <Presence member={member} />
      <b>{displayName(member)}</b>
      <span className="mute">· {member.state}</span>
      {task && (
        <>
          <span className="mute">·</span>
          <button className="linkish" type="button" onClick={() => openTask(task.id)}>
            working on #{task.seq} {task.title}
          </button>
        </>
      )}
    </header>
  )
}

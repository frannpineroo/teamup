import { useCallback, useMemo, useState } from 'react'
import { GroupMembersDialog } from './GroupDialogs'
import { useWorkspace } from '../../store/workspace'
import type { Channel, Member } from '../../types'
import { Conversation } from './Conversation'

export function ChannelPanel({ channel }: { channel: Channel }) {
  const { dispatch, index, currentUserId } = useWorkspace()
  const mentionCandidates = useMemo(
    () =>
      channel.participantIds
        .filter((id) => id !== currentUserId)
        .map((id) => index.membersById.get(id))
        .filter((m): m is Member => Boolean(m && m.kind === 'human')),
    [channel.participantIds, index, currentUserId],
  )
  const [membersOpen, setMembersOpen] = useState(false)
  const people = channel.participantIds.length
  const send = useCallback(
    (body: string) => dispatch({ type: 'send-message', threadId: channel.id, body }),
    [dispatch, channel.id],
  )
  return (
    <div className="session">
      <div className="channel-head">
        <h1>{channel.title}</h1>
        <p className="lead">{people === 1 ? '1 person' : `${people} people`}</p>
        {channel.kind === 'group' && (
          <button className="btn" type="button" onClick={() => setMembersOpen(true)}>
            Members
          </button>
        )}
      </div>
      {membersOpen && <GroupMembersDialog channel={channel} onClose={() => setMembersOpen(false)} />}
      <Conversation
        threadIds={[channel.id]}
        messages={channel.messages}
        draftKey={channel.id}
        label={`Message ${channel.title}`}
        emptyText={`No messages in ${channel.title} yet.`}
        send={send}
        mentionCandidates={mentionCandidates}
      />
    </div>
  )
}

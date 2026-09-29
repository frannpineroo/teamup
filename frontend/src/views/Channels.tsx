import { useCallback } from 'react'
import { useWorkspace } from '../store/workspace'
import type { Channel } from '../types'
import { Conversation } from './Conversation'

/** Team's Channels section: General first, then the viewer's groups. */
export function ChannelList({
  channels,
  selectedId,
  onOpen,
}: {
  channels: Channel[]
  selectedId: string | null
  onOpen: (id: string) => void
}) {
  return (
    <>
      <h2>Channels</h2>
      {channels.map((c) => (
        <button
          key={c.id}
          type="button"
          className={`person-row channel-row${selectedId === c.id ? ' on' : ''}`}
          onClick={() => onOpen(c.id)}
        >
          <span className="channel-mark" aria-hidden>
            #
          </span>
          <div>
            <b>{c.title}</b>
          </div>
        </button>
      ))}
    </>
  )
}

export function ChannelPanel({ channel }: { channel: Channel }) {
  const { dispatch } = useWorkspace()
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
      </div>
      <Conversation
        threadIds={[channel.id]}
        messages={channel.messages}
        draftKey={channel.id}
        label={`Message ${channel.title}`}
        emptyText={`No messages in ${channel.title} yet.`}
        send={send}
      />
    </div>
  )
}

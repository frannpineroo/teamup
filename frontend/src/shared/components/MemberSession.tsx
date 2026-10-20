import { useCallback, useMemo } from 'react'
import { isDirectBetween } from '../../store/selectors'
import { useWorkspace } from '../../store/workspace'
import type { Member } from '../../types'
import { Conversation } from './Conversation'
import { TeamHeader } from './TeamHeader'

/** One person in Team: the header and the one-to-one chat with them. */
export function MemberSession({ member }: { member: Member }) {
  const { dispatch, chats, currentUserId } = useWorkspace()
  const canChat = member.kind === 'human' && member.id !== currentUserId
  // Every one-to-one chat with them, not just the oldest: two people starting a chat at the
  // same time create two threads, and neither may hide its messages.
  const memberId = member.id
  const direct = useMemo(
    () => (canChat ? chats.filter((c) => !c.isGroup && isDirectBetween(c.participantIds, currentUserId, memberId)) : []),
    [canChat, memberId, chats, currentUserId],
  )
  const directIds = useMemo(() => direct.map((c) => c.id), [direct])
  const messages = useMemo(() => direct.flatMap((c) => c.messages).sort((a, b) => a.at.localeCompare(b.at)), [direct])
  const sendDirect = useCallback(
    (body: string) => dispatch({ type: 'send-direct', memberId, body }),
    [dispatch, memberId],
  )

  return (
    <div className="session">
      <TeamHeader member={member} />
      {member.id === currentUserId && <p className="self-message">This is you.</p>}
      {canChat && (
        <Conversation
          threadIds={directIds}
          messages={messages}
          draftKey={member.id}
          label={`Message ${member.name}`}
          emptyText={`No messages with ${member.name} yet.`}
          send={sendDirect}
          mentionCandidates={null}
        />
      )}
    </div>
  )
}

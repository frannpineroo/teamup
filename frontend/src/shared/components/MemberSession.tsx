import { useCallback, useMemo } from 'react'
import { displayName, memberCaption } from '../../lib/names'
import { isDirectBetween } from '../../store/selectors'
import { useWorkspace } from '../../store/workspace'
import type { Member } from '../../types'
import { Conversation } from './Conversation'
import { Avatar, Bar } from './ui'

/** One teammate or agent in Team: what they are doing, and the one-to-one chat with them. */
export function MemberSession({ member }: { member: Member }) {
  const { index, openTask, openFile, dispatch, chats, currentUserId } = useWorkspace()
  const task = member.currentTaskId ? index.tasksById.get(member.currentTaskId) : undefined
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
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <Avatar member={member} large />
        <div>
          <h1>{displayName(member)}</h1>
          <p className="lead">
            {memberCaption(member)} · {member.state}
          </p>
        </div>
      </div>

      <div className="facts">
        <div>
          <b>Now</b>
          <span>{member.activity}</span>
        </div>
        {task && (
          <div>
            <b>Working on</b>
            <button className="linkish" type="button" onClick={() => openTask(task.id)}>
              {task.title}
            </button>
          </div>
        )}
        {member.progress != null && (
          <div>
            <b>Progress</b>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Bar value={member.progress} /> {member.progress}%
            </span>
          </div>
        )}
        {member.files && member.files.length > 0 && (
          <div>
            <b>Files</b>
            <span>
              {member.files.map((path, i) => (
                <span key={path}>
                  {i > 0 ? ', ' : ''}
                  <button className="linkish" type="button" onClick={() => openFile(path)}>
                    {path.split('/').pop()}
                  </button>
                </span>
              ))}
            </span>
          </div>
        )}
        {member.notes && member.notes.length > 0 && (
          <div>
            <b>Activity</b>
            <span>{member.notes.join(' · ')}</span>
          </div>
        )}
      </div>

      {member.kind === 'agent' && <p className="mute">Agent runs arrive in phase 6.</p>}
      {member.kind === 'agent' && member.files?.[0] && (
        <div className="actions">
          <button
            className="btn primary"
            type="button"
            onClick={() => dispatch({ type: 'review-file', path: member.files![0] })}
          >
            Review changes
          </button>
        </div>
      )}

      {member.kind === 'human' && task && (
        <div className="actions">
          <button className="btn" type="button" onClick={() => openTask(task.id)}>
            Open task
          </button>
        </div>
      )}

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

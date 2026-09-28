import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { client } from '../client'
import { ApiError, type OrgMember } from '../client/types'
import type { OrgRole } from '../domain/types'
import { isOnline } from '../lib/privacy'
import { displayName, memberCaption, relativeTime } from '../lib/names'
import { useChatDraft, useComposerFocus } from '../store/composer'
import { isDirectBetween } from '../store/selectors'
import { useUi, useWorkspace } from '../store/workspace'
import { Avatar, Bar, Presence } from '../components/ui'
import { VirtualList } from '../components/VirtualList'
import type { Member, Message } from '../types'

export function Team() {
  const { workspace, index, memberId, openMember, openTask, openFile, dispatch, orgId, orgRole, toast, chats, currentUserId } = useWorkspace()
  const canAdmin = orgRole === 'owner' || orgRole === 'admin'
  const [roles, setRoles] = useState<Record<string, OrgRole>>({})
  useEffect(() => {
    let cancelled = false
    client
      .listMembers(orgId)
      .then((members: OrgMember[]) => {
        if (!cancelled) setRoles(Object.fromEntries(members.map((m) => [m.user.id, m.role])))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [orgId])
  const people = workspace.members.filter((m) => m.kind === 'human')
  const agents = workspace.members.filter((m) => m.kind === 'agent')
  const selected = index.membersById.get(memberId ?? people[0]?.id ?? '')
  const task = selected?.currentTaskId
    ? index.tasksById.get(selected.currentTaskId)
    : undefined
  const liveCount = workspace.members.filter((m) => isOnline(m.state)).length
  const canChat = selected?.kind === 'human' && selected.id !== currentUserId
  // Every one-to-one chat with them, not just the oldest: two people starting a chat at the
  // same time create two threads, and neither may hide its messages.
  const selectedId = selected?.id
  const messages = useMemo(
    () =>
      canChat && selectedId
        ? chats
            .filter((c) => isDirectBetween(c.participantIds, currentUserId, selectedId))
            .flatMap((c) => c.messages)
            .sort((a, b) => a.at.localeCompare(b.at))
        : [],
    [canChat, selectedId, chats, currentUserId],
  )
  const messageKey = useCallback((i: number) => messages[i].id, [messages])
  const messageEstimate = useCallback(() => MESSAGE_ESTIMATE, [])
  const renderMessage = useCallback(
    (i: number) => (
      <DirectMessage
        message={messages[i]}
        author={index.membersById.get(messages[i].authorId)}
        mine={messages[i].authorId === currentUserId}
      />
    ),
    [messages, index, currentUserId],
  )

  return (
    <div className="team-layout">
      <div className="team-list">
        <h2>
          People
          <span className="mute"> · {liveCount} online</span>
        </h2>
        {people.map((member) => (
          <button
            key={member.id}
            type="button"
            className={`person-row${selected?.id === member.id ? ' on' : ''}`}
            onClick={() => openMember(member.id)}
          >
            <Presence member={member} />
            <div>
              <b>{displayName(member)}</b>
              <div className="mute">{roles[member.id] ?? member.activity}</div>
            </div>
          </button>
        ))}

        <h2 style={{ marginTop: 18 }}>Agents</h2>
        {agents.map((member) => (
          <button
            key={member.id}
            type="button"
            className={`person-row${selected?.id === member.id ? ' on' : ''}`}
            onClick={() => openMember(member.id)}
          >
            <Presence member={member} />
            <div>
              <b>{displayName(member)}</b>
              <div className="mute">{member.activity}</div>
            </div>
          </button>
        ))}
        {agents.length === 0 && <div className="empty">No agents yet.</div>}

        {canAdmin && <InviteForm orgId={orgId} onError={toast} />}
      </div>

      {selected && (
        <div className="session">
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <Avatar member={selected} large />
            <div>
              <h1>{displayName(selected)}</h1>
              <p className="lead">
                {memberCaption(selected)} · {selected.state}
              </p>
            </div>
          </div>

          <div className="facts">
            <div>
              <b>Now</b>
              <span>{selected.activity}</span>
            </div>
            {task && (
              <div>
                <b>Working on</b>
                <button className="linkish" type="button" onClick={() => openTask(task.id)}>
                  {task.title}
                </button>
              </div>
            )}
            {selected.progress != null && (
              <div>
                <b>Progress</b>
                <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Bar value={selected.progress} /> {selected.progress}%
                </span>
              </div>
            )}
            {selected.files && selected.files.length > 0 && (
              <div>
                <b>Files</b>
                <span>
                  {selected.files.map((path, i) => (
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
            {selected.notes && selected.notes.length > 0 && (
              <div>
                <b>Activity</b>
                <span>{selected.notes.join(' · ')}</span>
              </div>
            )}
          </div>

          {selected.kind === 'agent' && <p className="mute">Agent runs arrive in phase 6.</p>}
          {selected.kind === 'agent' && selected.files?.[0] && (
            <div className="actions">
              <button
                className="btn primary"
                type="button"
                onClick={() => dispatch({ type: 'review-file', path: selected.files![0] })}
              >
                Review changes
              </button>
            </div>
          )}

          {selected.kind === 'human' && task && (
            <div className="actions">
              <button className="btn" type="button" onClick={() => openTask(task.id)}>
                Open task
              </button>
            </div>
          )}

          {canChat && (
            <section className="direct-chat">
              <h2>Messages</h2>
              <div className="direct-thread">
                {messages.length === 0 && (
                  <div className="empty">No messages with {selected.name} yet.</div>
                )}
                <VirtualList
                  count={messages.length}
                  getKey={messageKey}
                  estimateSize={messageEstimate}
                  renderRow={renderMessage}
                />
              </div>
              <DirectComposer memberId={selected.id} name={selected.name} />
            </section>
          )}
        </div>
      )}
    </div>
  )
}

const MESSAGE_ESTIMATE = 72

function DirectMessage({ message, author, mine }: { message: Message; author?: Member; mine: boolean }) {
  const { dispatch } = useUi()
  const [editing, setEditing] = useState(false)
  const [body, setBody] = useState(message.body)

  return (
    <article className={`chat-msg${mine ? ' mine' : ''}`}>
      {author && <Avatar member={author} />}
      <div>
        <b>{author ? displayName(author) : message.authorId}</b>
        <time>{relativeTime(message.at)}</time>
        {editing ? (
          <form
            className="chat-edit"
            onSubmit={(e) => {
              e.preventDefault()
              if (!body.trim()) return
              dispatch({ type: 'edit-message', messageId: message.id, body })
              setEditing(false)
            }}
          >
            <textarea autoFocus aria-label="Edit message" value={body} onChange={(e) => setBody(e.target.value)} />
            <div className="composer-row">
              <button className="btn" type="button" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button className="btn primary" type="submit">
                Save
              </button>
            </div>
          </form>
        ) : (
          <p>{message.body}</p>
        )}
        {mine && !editing && (
          <button
            className="chat-edit-btn"
            type="button"
            onClick={() => {
              setBody(message.body)
              setEditing(true)
            }}
          >
            Edit
          </button>
        )}
      </div>
    </article>
  )
}

/** Memoized with primitive props and reading only `useUi()` + its own draft, so presence
 * ticks and other drafts never re-render it (7.7/7.8 composer isolation). */
export const directComposerRenderCount = { current: 0 }

const DirectComposer = memo(function DirectComposer({ memberId, name }: { memberId: string; name: string }) {
  directComposerRenderCount.current += 1
  const draft = useChatDraft(memberId)
  const composerFocus = useComposerFocus()
  const { dispatch } = useUi()
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (composerFocus > 0) ref.current?.focus()
  }, [composerFocus])

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault()
        if (!draft.trim()) return
        dispatch({ type: 'send-direct', memberId, body: draft })
      }}
    >
      <textarea
        ref={ref}
        value={draft}
        aria-label={`Message ${name}`}
        placeholder={`Message ${name}`}
        onChange={(e) => dispatch({ type: 'set-chat-draft', sessionId: memberId, text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }}
      />
      <div className="composer-row">
        <span />
        <button className="btn primary" type="submit">
          Send
        </button>
      </div>
    </form>
  )
})

function errorText(err: unknown): string {
  return err instanceof ApiError || err instanceof Error ? err.message : 'That did not go through'
}

function InviteForm({ orgId, onError }: { orgId: string; onError: (text: string) => void }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<OrgRole>('member')
  const [token, setToken] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!email.trim()) return
    try {
      const created = await client.createInvitation(orgId, email.trim(), role)
      setToken(created.token)
      setEmail('')
    } catch (err) {
      onError(errorText(err))
    }
  }

  return (
    <form className="admin-form" onSubmit={submit}>
      <h2>Invite</h2>
      <label>
        Email
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        Role
        <select value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
          <option value="member">member</option>
          <option value="admin">admin</option>
        </select>
      </label>
      <button className="btn" type="submit">
        Create invitation
      </button>
      {token && (
        <div className="invite-token">
          <code>{token}</code>
          <button className="btn" type="button" onClick={() => void navigator.clipboard?.writeText(token)}>
            Copy
          </button>
          <p className="mute">Share this token; it is shown only once.</p>
        </div>
      )}
    </form>
  )
}

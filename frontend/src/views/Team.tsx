import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { client } from '../client'
import { ApiError, type OrgMember } from '../client/types'
import type { OrgRole } from '../domain/types'
import { isOnline } from '../lib/privacy'
import { displayName, memberCaption } from '../lib/names'
import { isDirectBetween } from '../store/selectors'
import { useWorkspace } from '../store/workspace'
import { Avatar, Bar, Presence, UnreadBadge } from '../components/ui'
import { ChannelList, ChannelPanel } from './Channels'
import { Conversation } from './Conversation'

export function Team() {
  const { workspace, index, memberId, channelId, channels, openChannel, unread, openMember, openTask, openFile, dispatch, orgId, orgRole, toast, chats, currentUserId } =
    useWorkspace()
  const channel = channels.find((c) => c.id === channelId)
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
  const selected = channel ? undefined : index.membersById.get(memberId ?? people[0]?.id ?? '')
  const task = selected?.currentTaskId
    ? index.tasksById.get(selected.currentTaskId)
    : undefined
  const liveCount = workspace.members.filter((m) => isOnline(m.state)).length
  const canChat = selected?.kind === 'human' && selected.id !== currentUserId
  // Every one-to-one chat with them, not just the oldest: two people starting a chat at the
  // same time create two threads, and neither may hide its messages.
  const selectedId = selected?.id
  const direct = useMemo(
    () =>
      canChat && selectedId
        ? chats.filter((c) => !c.isGroup && isDirectBetween(c.participantIds, currentUserId, selectedId))
        : [],
    [canChat, selectedId, chats, currentUserId],
  )
  const directIds = useMemo(() => direct.map((c) => c.id), [direct])
  const messages = useMemo(() => direct.flatMap((c) => c.messages).sort((a, b) => a.at.localeCompare(b.at)), [direct])
  const sendDirect = useCallback(
    (body: string) => {
      if (selectedId) dispatch({ type: 'send-direct', memberId: selectedId, body })
    },
    [dispatch, selectedId],
  )

  return (
    <div className="team-layout">
      <nav className="team-list" aria-label="Conversations">
        <ChannelList
          channels={channels}
          selectedId={channel?.id ?? null}
          onOpen={openChannel}
          onNew={() => dispatch({ type: 'set-prompt', prompt: 'new-group' })}
          unread={unread}
        />

        <h2 style={{ marginTop: 18 }}>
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
              <div className="mute">{member.state === 'working' ? member.activity : (roles[member.id] ?? member.activity)}</div>
            </div>
            <UnreadBadge unread={unread.byMember[member.id]} />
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

        {canAdmin && <InviteForm workspaceId={workspace.id} onError={toast} />}
      </nav>

      {channel && <ChannelPanel channel={channel} />}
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
            <Conversation
              threadIds={directIds}
              messages={messages}
              draftKey={selected.id}
              label={`Message ${selected.name}`}
              emptyText={`No messages with ${selected.name} yet.`}
              send={sendDirect}
              mentionCandidates={null}
            />
          )}
        </div>
      )}
    </div>
  )
}

function errorText(err: unknown): string {
  return err instanceof ApiError || err instanceof Error ? err.message : 'That did not go through'
}

function InviteForm({ workspaceId, onError }: { workspaceId: string; onError: (text: string) => void }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<OrgRole>('member')
  const [token, setToken] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!email.trim()) return
    try {
      const created = await client.createInvitation(workspaceId, email.trim(), role)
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

export { composerRenderCount as directComposerRenderCount } from './Conversation'

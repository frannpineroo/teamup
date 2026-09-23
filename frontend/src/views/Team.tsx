import { useEffect, useState, type FormEvent } from 'react'
import { client } from '../client'
import { ApiError, type OrgMember } from '../client/types'
import type { OrgRole } from '../domain/types'
import { isOnline } from '../lib/privacy'
import { displayName, memberCaption } from '../lib/names'
import { useWorkspace } from '../store/workspace'
import { Avatar, Bar, Presence } from '../components/ui'

export function Team() {
  const { workspace, memberId, openMember, openTask, openFile, dispatch, orgId, orgRole, toast } = useWorkspace()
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
  const selected = workspace.members.find((m) => m.id === (memberId ?? people[0]?.id))
  const task = selected?.currentTaskId
    ? workspace.tasks.find((t) => t.id === selected.currentTaskId)
    : undefined
  const liveCount = workspace.members.filter((m) => isOnline(m.state)).length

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

        {canAdmin && <AgentForm orgId={orgId} onError={toast} />}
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
          {selected.kind === 'agent' && (
            <div className="actions">
              <button
                className="btn"
                type="button"
                onClick={() => dispatch({ type: 'focus-composer' })}
              >
                Ask
              </button>
              {selected.files?.[0] && (
                <button
                  className="btn primary"
                  type="button"
                  onClick={() => dispatch({ type: 'review-file', path: selected.files![0] })}
                >
                  Review changes
                </button>
              )}
            </div>
          )}

          {selected.kind === 'human' && (
            <div className="actions">
              <button
                className="btn"
                type="button"
                onClick={() => dispatch({ type: 'focus-composer' })}
              >
                Message
              </button>
              {task && (
                <button className="btn" type="button" onClick={() => openTask(task.id)}>
                  Open task
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function errorText(err: unknown): string {
  return err instanceof ApiError || err instanceof Error ? err.message : 'That did not go through'
}

function AgentForm({ orgId, onError }: { orgId: string; onError: (text: string) => void }) {
  const [name, setName] = useState('')
  const [provider, setProvider] = useState('')
  const [model, setModel] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const input = { name: name.trim(), provider: provider.trim(), model: model.trim() }
    if (!input.name || !input.provider || !input.model) return
    setBusy(true)
    try {
      // The new agent reaches the store through the snapshot reload that follows.
      await client.createAgent(orgId, input)
      setName('')
      setProvider('')
      setModel('')
    } catch (err) {
      onError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="admin-form" onSubmit={submit}>
      <h2>New agent</h2>
      <label>
        Agent name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Provider
        <input value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="Claude" />
      </label>
      <label>
        Model
        <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Opus" />
      </label>
      <button className="btn" type="submit" disabled={busy}>
        Create agent
      </button>
    </form>
  )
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

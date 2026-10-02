import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { client } from '../client'
import { errorCode, type OrgMember, type PendingInvitation } from '../client/types'
import { Dialog } from '../components/Dialog'
import type { OrgRole } from '../domain/types'
import { useSession } from '../store/session'
import { liveTabCount, terminal, useTerminal } from '../store/terminal'
import { useDomain, type FolderState } from '../store/workspace'
import { LinkRepo } from './LinkRepo'

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That did not go through')

type Section = 'personalization' | 'account' | 'general' | 'members' | 'invitations' | 'danger'

/** App settings, then the open project's. Opens in Personalization. */
export function Settings() {
  const { workspace, workspaceRole, gitFolder, currentUserId } = useDomain()
  const { session } = useSession()
  const [section, setSection] = useState<Section>('personalization')
  const canAdmin = workspaceRole === 'owner' || workspaceRole === 'admin'
  const name = session.workspaces.find((w) => w.id === workspace.id)?.name ?? workspace.name
  const item = (id: Section, label: string) => (
    <button type="button" className={section === id ? 'on' : ''} aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}>
      {label}
    </button>
  )
  return (
    <section className="settings" data-testid="settings">
      <nav className="settings-nav" aria-label="Settings sections">
        <h2>App</h2>
        {item('personalization', 'Personalization')}
        {item('account', 'Account')}
        <h2 title={name}>{name}</h2>
        {item('general', 'General')}
        {item('members', 'Members')}
        {canAdmin && item('invitations', 'Invitations')}
        {workspaceRole === 'owner' && item('danger', 'Danger zone')}
      </nav>
      <div className="settings-body">
        {section === 'personalization' && <Personalization />}
        {section === 'account' && <Account />}
        {section === 'general' && (
          <>
            <h1>General</h1>
            <ProjectForm key={workspace.id} canAdmin={canAdmin} />
            <ThisComputer folder={gitFolder} />
          </>
        )}
        {section === 'members' && (
          <>
            <Members workspaceId={workspace.id} myRole={workspaceRole} myId={currentUserId} />
            <LeaveProject workspaceId={workspace.id} myId={currentUserId} />
          </>
        )}
        {section === 'invitations' && canAdmin && <Invitations workspaceId={workspace.id} canInviteOwners={workspaceRole === 'owner'} />}
        {section === 'danger' && workspaceRole === 'owner' && <DangerZone workspaceId={workspace.id} name={name} />}
      </div>
    </section>
  )
}

function Personalization() {
  const layout = useTerminal((s) => s.layout)
  return (
    <>
      <h1>Personalization</h1>
      <div className="settings-block">
        <h2>Terminal tabs</h2>
        <p className="mute">Where open terminals are listed.</p>
        <div className="segmented" role="radiogroup" aria-label="Terminal tabs">
          {(['sidebar', 'tabs'] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={layout === l} onClick={() => terminal.setLayout(l)}>
              {l === 'sidebar' ? 'Sidebar' : 'Tabs'}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

function Account() {
  const { session, signOut } = useSession()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const go = async () => {
    if (busy.current) return
    busy.current = true
    setAsking(false)
    setError(null)
    try {
      await signOut()
    } catch (err) {
      setError(message(err))
    } finally {
      busy.current = false
    }
  }
  return (
    <>
      <h1>Account</h1>
      <div className="settings-block">
        <h2>{session.user.name}</h2>
        <p className="mute">{session.user.email}</p>
      </div>
      <div className="settings-block">
        <button className="btn" type="button" onClick={() => (liveTabCount(terminal.getState()) > 0 ? setAsking(true) : void go())}>
          Log out
        </button>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {asking && (
        <ConfirmDialog label="Log out" text="Running terminals will be closed" confirm="Log out" onCancel={() => setAsking(false)} onConfirm={() => void go()} />
      )}
    </>
  )
}

function ProjectForm({ canAdmin }: { canAdmin: boolean }) {
  const { workspace } = useDomain()
  const { session, refresh } = useSession()
  const meta = session.workspaces.find((w) => w.id === workspace.id)
  const [name, setName] = useState(meta?.name ?? workspace.name)
  const [repoUrl, setRepoUrl] = useState(meta?.repoUrl ?? '')
  const [branch, setBranch] = useState(meta?.defaultBranch ?? 'main')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      await client.updateWorkspace(workspace.id, { name: name.trim(), repoUrl: repoUrl.trim() || null, defaultBranch: branch.trim() })
      await refresh()
      setSaved(true)
    } catch (err) {
      setError(message(err))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <form className="admin-form" onSubmit={submit}>
      <h2>Project</h2>
      <label>
        Name
        <input value={name} readOnly={!canAdmin} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Git URL
        <input value={repoUrl} readOnly={!canAdmin} onChange={(e) => setRepoUrl(e.target.value)} />
      </label>
      <label>
        Default branch
        <input value={branch} readOnly={!canAdmin} onChange={(e) => setBranch(e.target.value)} />
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {saved && <p className="mute">Saved</p>}
      {canAdmin && (
        <button className="btn primary" type="submit" disabled={busy || !name.trim()}>
          Save
        </button>
      )}
    </form>
  )
}

function ThisComputer({ folder }: { folder: FolderState }) {
  const [relinking, setRelinking] = useState(false)
  const path = folder.status === 'ready' && folder.folder.state !== 'none' ? folder.folder.path : null
  return (
    <div className="settings-block">
      <h2>This computer</h2>
      {relinking ? (
        <LinkRepo missing={folder.status === 'ready' && folder.folder.state === 'missing'} onCancel={() => setRelinking(false)} />
      ) : (
        <>
          <p>
            {path ? <code>{path}</code> : <span className="mute">Not linked</span>}
            {folder.status === 'ready' && folder.folder.state === 'missing' && <span className="mute"> (folder not found)</span>}
          </p>
          <button className="btn" type="button" onClick={() => setRelinking(true)}>
            Change folder…
          </button>
        </>
      )}
    </div>
  )
}

const ROLES: OrgRole[] = ['owner', 'admin', 'member', 'guest']

function ConfirmDialog({
  label,
  text,
  confirm,
  onCancel,
  onConfirm,
}: {
  label: string
  text: string
  confirm: string
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog label={label} onClose={onCancel}>
      <div className="modal-body">
        <h2>{label}</h2>
        <p>{text}</p>
        <div className="composer-row">
          <button className="btn" type="button" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn danger" type="button" onClick={onConfirm}>
            {confirm}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

function Members({ workspaceId, myRole, myId }: { workspaceId: string; myRole: OrgRole; myId: string }) {
  const { membershipVersion } = useDomain()
  const [members, setMembers] = useState<OrgMember[]>([])
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<OrgMember | null>(null)
  const busyRef = useRef(false)
  const canAdmin = myRole === 'owner' || myRole === 'admin'
  const load = useCallback(() => {
    client.listWorkspaceMembers(workspaceId).then(setMembers, (err) => setError(message(err)))
  }, [workspaceId])
  // Reload whenever memberships change elsewhere (the server's resync).
  useEffect(load, [load, membershipVersion])

  async function run(fn: () => Promise<unknown>) {
    if (busyRef.current) return
    busyRef.current = true
    setError(null)
    try {
      await fn()
      load()
    } catch (err) {
      setError(message(err))
    } finally {
      busyRef.current = false
    }
  }

  // Admins manage members and admins; only owners touch owners. Your own row is Leave.
  const editable = (m: OrgMember) => canAdmin && m.user.id !== myId && (myRole === 'owner' || m.role !== 'owner')
  const choices = myRole === 'owner' ? ROLES : ROLES.filter((r) => r !== 'owner')
  const nameOf = (m: OrgMember) => m.user.name || m.user.email

  return (
    <div className="settings-block">
      <h2>Members</h2>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <ul aria-label="Members" className="settings-list">
        {members.map((m) => (
          <li key={m.user.id}>
            <span>{nameOf(m)}</span>
            {editable(m) ? (
              <>
                <select
                  aria-label={`Role of ${nameOf(m)}`}
                  value={m.role}
                  onChange={(e) => void run(() => client.updateMember(workspaceId, m.user.id, e.target.value as OrgRole))}
                >
                  {choices.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <button className="btn" type="button" aria-label={`Remove ${nameOf(m)}`} onClick={() => setRemoving(m)}>
                  Remove
                </button>
              </>
            ) : (
              <span className="mute">{m.role}</span>
            )}
          </li>
        ))}
      </ul>
      {removing && (
        <ConfirmDialog
          label="Remove member"
          text={`Remove ${nameOf(removing)} from this project?`}
          confirm="Remove"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const m = removing
            setRemoving(null)
            void run(() => client.removeMember(workspaceId, m.user.id))
          }}
        />
      )}
    </div>
  )
}

function LeaveProject({ workspaceId, myId }: { workspaceId: string; myId: string }) {
  const { refresh, closeProject } = useSession()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)

  async function leave() {
    if (busyRef.current) return
    busyRef.current = true
    setAsking(false)
    setError(null)
    try {
      await client.removeMember(workspaceId, myId)
      await refresh()
      closeProject()
    } catch (err) {
      setError(errorCode(err) === 'conflict' ? 'Transfer ownership first' : message(err))
      busyRef.current = false
    }
  }

  return (
    <div className="settings-block">
      <button className="btn" type="button" onClick={() => setAsking(true)}>
        Leave project…
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {asking && (
        <ConfirmDialog
          label="Leave project"
          text="You will lose access to this project."
          confirm="Leave"
          onCancel={() => setAsking(false)}
          onConfirm={() => void leave()}
        />
      )}
    </div>
  )
}

function DangerZone({ workspaceId, name }: { workspaceId: string; name: string }) {
  const { refresh, closeProject } = useSession()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)

  async function remove() {
    if (busyRef.current || typed !== name) return
    busyRef.current = true
    setError(null)
    try {
      await client.deleteWorkspace(workspaceId)
      await refresh()
      closeProject()
    } catch (err) {
      setError(message(err))
      busyRef.current = false
    }
  }

  return (
    <div className="settings-block danger-zone">
      <h2>Danger zone</h2>
      <button className="btn danger" type="button" onClick={() => setOpen(true)}>
        Delete project…
      </button>
      {open && (
        <Dialog label="Delete project" onClose={() => setOpen(false)}>
          <div className="modal-body admin-form">
            <h2>Delete {name}?</h2>
            <p>Tasks, chats and history of this project are deleted for everyone. This cannot be undone.</p>
            <label>
              Type the project name
              <input value={typed} onChange={(e) => setTyped(e.target.value)} />
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="composer-row">
              <button className="btn" type="button" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button className="btn danger" type="button" disabled={typed !== name} onClick={() => void remove()}>
                Delete
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}

function Invitations({ workspaceId, canInviteOwners }: { workspaceId: string; canInviteOwners: boolean }) {
  const [pending, setPending] = useState<PendingInvitation[]>([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<OrgRole>('member')
  const [token, setToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  const load = useCallback(() => {
    client.listInvitations(workspaceId).then(setPending, (err) => setError(message(err)))
  }, [workspaceId])
  useEffect(load, [load])

  async function invite(e: FormEvent) {
    e.preventDefault()
    if (busyRef.current || !email.trim()) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const created = await client.createInvitation(workspaceId, email.trim(), role)
      setToken(created.token)
      setEmail('')
      load()
    } catch (err) {
      setError(message(err))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    try {
      await client.revokeInvitation(workspaceId, id)
      load()
    } catch (err) {
      setError(message(err))
    }
  }

  return (
    <div className="settings-block">
      <h2>Invitations</h2>
      <form className="admin-form" onSubmit={invite}>
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Role
          <select value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
            <option value="member">member</option>
            <option value="admin">admin</option>
            <option value="guest">guest</option>
            {canInviteOwners && <option value="owner">owner</option>}
          </select>
        </label>
        <button className="btn" type="submit" disabled={busy || !email.trim()}>
          Create invitation
        </button>
      </form>
      {token && (
        <div className="invite-token">
          <code>{token}</code>
          <button className="btn" type="button" onClick={() => void navigator.clipboard?.writeText(token)}>
            Copy
          </button>
          <p className="mute">Share this token; it is shown only once.</p>
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <ul aria-label="Pending invitations" className="settings-list">
        {pending.map((inv) => (
          <li key={inv.id}>
            <span>{inv.email}</span>
            <span className="mute">{inv.role}</span>
            <span className="mute">{inv.expired ? 'Expired' : `Expires ${new Date(inv.expiresAt).toLocaleDateString()}`}</span>
            <button className="btn" type="button" onClick={() => void revoke(inv.id)}>
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

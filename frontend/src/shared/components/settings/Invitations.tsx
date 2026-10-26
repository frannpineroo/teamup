import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { client } from '../../../client'
import { type PendingInvitation } from '../../../client/types'
import type { OrgRole } from '../../../domain/types'
import { message } from './message'
import { Button } from '../Button'

export function Invitations({ workspaceId, canInviteOwners }: { workspaceId: string; canInviteOwners: boolean }) {
  const [pending, setPending] = useState<PendingInvitation[]>([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<OrgRole>('member')
  const [token, setToken] = useState<{ value: string; email: string; emailSent: boolean } | null>(null)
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
      setToken({ value: created.token, email: created.invitation.email, emailSent: created.emailSent })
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
      <h2 className="section-head">Invitations</h2>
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
        <Button type="submit" disabled={busy || !email.trim()}>
          Create invitation
        </Button>
      </form>
      {token && (
        <div className="invite-token">
          <p className="mute">{token.emailSent ? `Invitation sent to ${token.email}.` : 'Email not sent; share the token.'}</p>
          <code>{token.value}</code>
          <Button type="button" onClick={() => void navigator.clipboard?.writeText(token.value)}>
            Copy
          </Button>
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
            {inv.declined ? (
              <span className="mute">Declined</span>
            ) : (
              <>
                <span className="mute">{inv.expired ? 'Expired' : `Expires ${new Date(inv.expiresAt).toLocaleDateString()}`}</span>
                <Button type="button" onClick={() => void revoke(inv.id)}>
                  Revoke
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

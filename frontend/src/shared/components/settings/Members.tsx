import { useCallback, useEffect, useRef, useState } from 'react'
import { client } from '../../../client'
import { type OrgMember } from '../../../client/types'
import type { OrgRole } from '../../../domain/types'
import { useDomain } from '../../../store/workspace'
import { message } from './message'
import { ConfirmDialog } from './ConfirmDialog'
import { Button } from '../Button'

const ROLES: OrgRole[] = ['owner', 'admin', 'member', 'guest']

export function Members({ workspaceId, myRole, myId }: { workspaceId: string; myRole: OrgRole; myId: string }) {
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
      <h2 className="section-head">Members</h2>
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
                <Button type="button" aria-label={`Remove ${nameOf(m)}`} onClick={() => setRemoving(m)}>
                  Remove
                </Button>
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

import { useEffect, useState } from 'react'
import { client } from '../../client'
import type { MyInvitation } from '../../client/types'
import { useSession } from '../../store/session'
import { Button } from './Button'

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That did not go through')

/** Home's invitations to the signed-in email: Accept opens the project, Decline drops the
 * row. Renders nothing when there are none. */
export function PendingInvitations() {
  const { openProject, refresh } = useSession()
  const [rows, setRows] = useState<MyInvitation[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    client.listMyInvitations().then(
      (list) => {
        if (live) setRows(list)
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [])

  async function act(id: string, run: () => Promise<void>) {
    if (busy) return
    setBusy(id)
    setError(null)
    try {
      await run()
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(null)
    }
  }

  const accept = (inv: MyInvitation) =>
    act(inv.id, async () => {
      const { workspace } = await client.acceptInvitationById(inv.id)
      setRows((r) => r.filter((x) => x.id !== inv.id))
      await refresh()
      openProject(workspace.id)
    })

  const decline = (inv: MyInvitation) =>
    act(inv.id, async () => {
      await client.declineInvitation(inv.id)
      setRows((r) => r.filter((x) => x.id !== inv.id))
    })

  if (rows.length === 0 && !error) return null
  return (
    <section className="start-invitations" aria-label="Invitations">
      <h2>Invitations</h2>
      <ul>
        {rows.map((inv) => (
          <li key={inv.id} className="start-invitation">
            <span className="start-invitation-text">
              <b>{inv.workspace.name}</b>
              <span className="mute">
                from {inv.invitedBy.name} · {inv.role}
              </span>
            </span>
            <Button size="sm" disabled={busy !== null} onClick={() => void accept(inv)}>
              Accept
            </Button>
            <Button size="sm" disabled={busy !== null} onClick={() => void decline(inv)}>
              Decline
            </Button>
          </li>
        ))}
      </ul>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

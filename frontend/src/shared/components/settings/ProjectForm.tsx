import { useRef, useState, type FormEvent } from 'react'
import { client } from '../../../client'
import { useSession } from '../../../store/session'
import { useDomain } from '../../../store/workspace'
import { message } from './message'
import { Button } from '../Button'

export function ProjectForm({ canAdmin }: { canAdmin: boolean }) {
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
      <h2 className="section-head">Project</h2>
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
        <Button variant="primary" type="submit" disabled={busy || !name.trim()}>
          Save
        </Button>
      )}
    </form>
  )
}

import { useRef, useState, type FormEvent } from 'react'
import { client } from '../../client'
import type { SessionWorkspace } from '../../client/types'
import { Dialog } from './Dialog'
import { Button } from './Button'

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That did not go through')

/** Creates a project: name, optional Git URL, default branch. Used by Home and the switcher. */
export function NewProjectDialog({
  initial,
  onClose,
  onCreated,
}: {
  initial?: { name?: string; repoUrl?: string }
  onClose: () => void
  onCreated: (ws: SessionWorkspace) => void | Promise<void>
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [repoUrl, setRepoUrl] = useState(initial?.repoUrl ?? '')
  const [branch, setBranch] = useState('main')
  const [busy, setBusy] = useState(false)
  // State updates are async: a double click submits twice before `busy` re-renders.
  const busyRef = useRef(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busyRef.current || !name.trim()) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const ws = await client.createWorkspace({
        name: name.trim(),
        repoUrl: repoUrl.trim() || null,
        defaultBranch: branch.trim() || 'main',
      })
      await onCreated(ws)
    } catch (err) {
      setError(message(err))
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <Dialog label="New project" onClose={onClose}>
      <form className="modal-body admin-form" onSubmit={submit}>
        <h2>New project</h2>
        <label>
          Name
          <input autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Git URL
          <input value={repoUrl} placeholder="Optional" onChange={(e) => setRepoUrl(e.target.value)} />
        </label>
        <label>
          Default branch
          <input value={branch} onChange={(e) => setBranch(e.target.value)} />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="composer-row">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !name.trim()}>
            Create
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Several projects share the picked repository: pick one. */
export function ChooseProjectDialog({
  projects,
  onClose,
  onChoose,
}: {
  projects: SessionWorkspace[]
  onClose: () => void
  onChoose: (id: string) => void
}) {
  return (
    <Dialog label="Choose a project" onClose={onClose}>
      <div className="modal-body">
        <h2>Choose a project</h2>
        <p className="mute">This repository belongs to more than one project.</p>
        <ul className="project-choices">
          {projects.map((p) => (
            <li key={p.id}>
              <button className="row-btn" type="button" onClick={() => onChoose(p.id)}>
                <b>{p.name}</b>
                {p.repoUrl && <span className="mute"> {p.repoUrl}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  )
}

import { useState } from 'react'
import { errorCode } from '../../client/types'
import { useDomain } from '../../store/workspace'

const COPY: Record<string, string> = {
  not_a_repo: 'That folder is not a git repository.',
  git_missing: 'Install Git to clone from teamup.',
  destination_exists: 'A folder with that name already exists there and is not empty.',
}

export function explain(err: unknown): string {
  const code = errorCode(err)
  const copy = code ? COPY[code] : undefined
  if (copy) return copy
  return err instanceof Error && err.message ? err.message : 'That did not work.'
}

/** Links the active workspace to a clone on this device: clone it, or pick a folder. */
export function LinkRepo({ missing, onCancel }: { missing: boolean; onCancel?: () => void }) {
  const { pickFolder, linkFolder, cloneRepo } = useDomain()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState<'clone' | 'link' | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(kind: 'clone' | 'link') {
    setError(null)
    let picked = ''
    try {
      picked = await pickFolder()
    } catch (err) {
      setError(explain(err))
      return
    }
    if (!picked) return
    setBusy(kind)
    try {
      if (kind === 'clone') await cloneRepo(url.trim(), picked)
      else await linkFolder(picked)
      onCancel?.()
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="link-repo">
      <h1>Link this project to your local repository</h1>
      {missing && <p className="mute">The linked folder is missing.</p>}
      <section>
        <h2>Clone a repository</h2>
        <input
          placeholder="https://github.com/org/repo.git"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={busy !== null}
        />
        <button
          className="btn primary"
          type="button"
          disabled={!url.trim() || busy !== null}
          onClick={() => void run('clone')}
        >
          {busy === 'clone' ? 'Cloning…' : 'Choose where to clone…'}
        </button>
      </section>
      <section>
        <h2>Already cloned it?</h2>
        <button className="btn" type="button" disabled={busy !== null} onClick={() => void run('link')}>
          Use an existing folder
        </button>
      </section>
      {error && (
        <p className="link-error" role="alert">
          {error}
        </p>
      )}
      {onCancel && (
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  )
}

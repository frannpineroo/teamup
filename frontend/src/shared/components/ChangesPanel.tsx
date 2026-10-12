import { useEffect, useRef, useState } from 'react'
import type { GitChange } from '../../client/types'
import type { GitBusy } from '../../store/gitActions'
import { Button } from './Button'

const MARK: Record<GitChange['kind'], string> = { modified: 'M', added: 'A', deleted: 'D' }

/** "Changes (N)": pick the files that go into a commit, write the message, commit. New
 * files come in checked; files that disappear leave the selection. */
export function ChangesPanel({
  changes,
  busy,
  selected,
  onOpen,
  onCommit,
}: {
  changes: GitChange[]
  busy: GitBusy
  selected: string | null
  onOpen(path: string): void
  onCommit(paths: string[], message: string): Promise<boolean>
}) {
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState('')
  const [open, setOpen] = useState(true)
  const known = useRef<Set<string>>(new Set())

  // Only paths still present can be unchecked; a path seen for the first time is checked.
  useEffect(() => {
    const paths = new Set(changes.map((c) => c.path))
    setUnchecked((prev) => new Set([...prev].filter((p) => paths.has(p) && known.current.has(p))))
    known.current = paths
  }, [changes])

  if (changes.length === 0) return null
  const picked = changes.filter((c) => !unchecked.has(c.path)).map((c) => c.path)
  const canCommit = !busy && picked.length > 0 && message.trim() !== ''
  const label = busy === 'commit' ? 'Committing…' : picked.length === 1 ? 'Commit 1 file' : `Commit ${picked.length} files`

  const commit = async () => {
    if (!canCommit) return
    if (await onCommit(picked, message)) setMessage('')
  }
  const toggle = (path: string) =>
    setUnchecked((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  return (
    <section className="changes-panel" aria-label="Changes">
      <button type="button" className="changes-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        Changes ({changes.length})
      </button>
      {open && (
        <>
          <div className="changes-select">
            <Button type="button" variant="ghost" size="sm" onClick={() => setUnchecked(new Set())}>
              Select all
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setUnchecked(new Set(changes.map((c) => c.path)))}>
              Select none
            </Button>
          </div>
          <ul className="changes-list">
            {changes.map((c) => (
              <li key={c.path} className={selected === c.path ? 'on' : ''}>
                <input type="checkbox" aria-label={c.path} checked={!unchecked.has(c.path)} onChange={() => toggle(c.path)} />
                <button type="button" onClick={() => onOpen(c.path)}>
                  {c.path}
                </button>
                <span className={`git-mark ${c.kind}`}>{MARK[c.kind]}</span>
              </li>
            ))}
          </ul>
          <textarea
            placeholder="Commit message"
            value={message}
            rows={3}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void commit()
              }
            }}
          />
          <Button variant="primary" type="button" disabled={!canCommit} onClick={() => void commit()}>
            {label}
          </Button>
        </>
      )}
    </section>
  )
}

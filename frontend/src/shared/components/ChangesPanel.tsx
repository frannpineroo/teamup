import { useState } from 'react'
import type { GitChange } from '../../client/types'
import { Button } from './Button'

const MARK: Record<GitChange['kind'], string> = { modified: 'M', added: 'A', deleted: 'D' }

/** "Changes (N)": the changed files, each with a checkbox for the next commit. */
export function ChangesPanel({
  changes,
  selected,
  isPicked,
  onToggle,
  onAll,
  onNone,
  onOpen,
}: {
  changes: GitChange[]
  selected: string | null
  isPicked(path: string): boolean
  onToggle(path: string): void
  onAll(): void
  onNone(): void
  onOpen(path: string): void
}) {
  const [open, setOpen] = useState(true)
  if (changes.length === 0) return null
  return (
    <section className="changes-panel" aria-label="Changes">
      <button type="button" className="changes-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        Changes ({changes.length})
      </button>
      {open && (
        <>
          <div className="changes-select">
            <Button variant="ghost" size="sm" onClick={onAll}>
              Select all
            </Button>
            <Button variant="ghost" size="sm" onClick={onNone}>
              Select none
            </Button>
          </div>
          <ul className="changes-list">
            {changes.map((c) => (
              <li key={c.path} className={selected === c.path ? 'on' : ''}>
                <input type="checkbox" aria-label={c.path} checked={isPicked(c.path)} onChange={() => onToggle(c.path)} />
                <button type="button" onClick={() => onOpen(c.path)}>
                  {c.path}
                </button>
                <span className={`git-mark ${c.kind}`}>{MARK[c.kind]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

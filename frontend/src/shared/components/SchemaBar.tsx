import { useState } from 'react'
import type { DbWarning } from '../../client/types'
import { Button } from './Button'

/** Database top bar: summary, zoom, and the statements that could not be read. */
export function SchemaBar({
  tables,
  added,
  changed,
  removed,
  warnings,
  stale,
  onFit,
  onZoom,
  onOpen,
  onRetry,
}: {
  tables: number
  added: number
  changed: number
  removed: number
  warnings: DbWarning[]
  stale: boolean
  onFit(): void
  onZoom(factor: number): void
  onOpen(path: string): void
  onRetry(): void
}) {
  const [open, setOpen] = useState(false)
  const parts = [`${tables} tables`, added && `${added} new`, changed && `${changed} changed`, removed && `${removed} removed`].filter(Boolean)
  return (
    <div className="schema-bar">
      <span>{parts.join(' · ')}</span>
      {stale && (
        <span className="mute">
          Could not read the schema.{' '}
          <Button type="button" onClick={onRetry}>
            Retry
          </Button>
        </span>
      )}
      {warnings.length > 0 && (
        <Button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {warnings.length} not understood
        </Button>
      )}
      <span className="schema-zoom">
        <Button type="button" onClick={onFit}>
          Fit
        </Button>
        <Button type="button" aria-label="Zoom out" onClick={() => onZoom(1 / 1.25)}>
          −
        </Button>
        <Button type="button" aria-label="Zoom in" onClick={() => onZoom(1.25)}>
          +
        </Button>
      </span>
      {open && (
        <ul className="schema-warnings">
          {warnings.map((w, i) => (
            <li key={i}>
              {w.path ? (
                <button className="linkish" type="button" onClick={() => onOpen(w.path)}>
                  {w.path}:{w.line} — {w.message}
                </button>
              ) : (
                w.message
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

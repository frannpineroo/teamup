import { useEffect, useRef, useState } from 'react'
import { PRIORITIES } from '../../lib/priority'
import type { TaskPriority } from '../../types'
import { Button } from './Button'

/** Neutral priority bars; only urgent carries a warning color. */
export function PriorityDot({ priority }: { priority: TaskPriority }) {
  if (priority === 'none') return null
  const label = PRIORITIES.find((p) => p.id === priority)!.label
  const level = priority === 'low' ? 1 : priority === 'medium' ? 2 : 3
  return <span className={`priority-bars${priority === 'urgent' ? ' urgent' : ''}`} role="img" aria-label={`${label} priority`} data-level={level}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M5 19v-4" />{level >= 2 && <path d="M12 19V9" />}{level >= 3 && <path d="M19 19V3" />}
    </svg>
  </span>
}

/** The priority as a pill that opens a menu of the five levels. */
export function PriorityPill({ priority, onChange }: { priority: TaskPriority; onChange: (p: TaskPriority) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close, true)
    document.addEventListener('keydown', close, true)
    return () => {
      document.removeEventListener('mousedown', close, true)
      document.removeEventListener('keydown', close, true)
    }
  }, [open])
  const current = PRIORITIES.find((p) => p.id === priority)!
  return (
    <span ref={ref} style={{ position: 'relative' }}>
      <Button
        size="sm"
        className={priority === 'none' ? 'mute' : undefined}
        aria-label="Priority"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <PriorityDot priority={priority} />
        {priority === 'none' ? 'Priority' : current.label}
      </Button>
      {open && (
        <div className="menu-pop" role="menu">
          {PRIORITIES.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                if (p.id !== priority) onChange(p.id)
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

import { useEffect, useRef, useState } from 'react'
import { PRIORITIES } from '../../lib/priority'
import type { TaskPriority } from '../../types'
import { Button } from './Button'

const DOT: Record<TaskPriority, string> = {
  urgent: 'var(--danger)',
  high: 'var(--label-orange)',
  medium: 'var(--label-yellow)',
  low: 'var(--text-3)',
  none: 'transparent',
}

/** A small colored dot for the priority; nothing for none. */
export function PriorityDot({ priority }: { priority: TaskPriority }) {
  if (priority === 'none') return null
  const label = PRIORITIES.find((p) => p.id === priority)!.label
  return <span className="priority-dot" role="img" aria-label={`${label} priority`} style={{ ['--dot-color' as string]: DOT[priority] }} />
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

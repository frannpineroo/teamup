import { Fragment, useEffect, useRef, useState } from 'react'
import type { GitActionId, GitMenuItem } from '../../lib/gitMenu'
import { Button } from './Button'
import { icons } from './ui'

/** A full-width button that runs the suggested action, plus a chevron with every action;
 * the ones that cannot run stay listed, disabled, with why. */
export function SplitAction({
  suggested,
  groups,
  busyLabel,
  onRun,
}: {
  suggested: GitMenuItem
  groups: GitMenuItem[][]
  busyLabel?: string
  onRun(id: GitActionId): void
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const run = (id: GitActionId) => {
    setOpen(false)
    onRun(id)
  }

  return (
    <div className="split-action" ref={box}>
      <Button className="split-main" disabled={suggested.reason !== ''} title={suggested.reason || undefined} onClick={() => run(suggested.id)}>
        {busyLabel ?? suggested.label}
      </Button>
      <Button className="split-more" iconOnly aria-label="More git actions" aria-haspopup="menu" aria-expanded={open} icon={icons.chevron} onClick={() => setOpen(!open)} />
      {open && (
        <div
          className="split-menu"
          role="menu"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              setOpen(false)
            }
          }}
        >
          {groups.map((group, g) => (
            <Fragment key={g}>
              {g > 0 && <hr role="separator" />}
              {group.map((item) => (
                <button key={item.id} type="button" role="menuitem" disabled={item.reason !== ''} onClick={() => run(item.id)}>
                  <span>{item.label}</span>
                  {item.reason && <small>{item.reason}</small>}
                </button>
              ))}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  )
}

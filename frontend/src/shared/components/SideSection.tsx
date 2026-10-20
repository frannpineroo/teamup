import { useState, type ReactNode } from 'react'
import { loadSectionOpen, saveSectionOpen } from '../../lib/sidebarPref'

/** A collapsible sidebar section with a thin guide line for its rows. `defaultOpen` is what
 * it starts as until the user toggles it on this device. */
export function SideSection({
  id,
  title,
  action,
  defaultOpen = true,
  children,
}: {
  id: string
  title: string
  action?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(() => loadSectionOpen(id, defaultOpen))
  const toggle = () => {
    setOpen(!open)
    saveSectionOpen(id, !open)
  }
  return (
    <section className="side-section" aria-label={title}>
      <header className="side-section-head section-head">
        <button type="button" aria-expanded={open} onClick={toggle}>
          <svg viewBox="0 0 16 16" aria-hidden className={open ? 'chev open' : 'chev'}>
            <path d="M6 4l4 4-4 4" />
          </svg>
          {title}
        </button>
        {action}
      </header>
      {open && <div className="side-section-body">{children}</div>}
    </section>
  )
}

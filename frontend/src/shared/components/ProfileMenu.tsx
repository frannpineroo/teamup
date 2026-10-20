import { useEffect, useRef, useState } from 'react'
import { useSession } from '../../store/session'

export function ProfileMenu({
  onSettings,
  selected,
  settingsLabel = 'Settings',
  placement = 'up',
}: {
  onSettings(): void
  selected: boolean
  settingsLabel?: string
  /** 'up' from the bottom of the rail, 'down' from the title bar. */
  placement?: 'up' | 'down'
}) {
  const { session, signOut } = useSession()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    ref.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
    }
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('keydown', close)
    window.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('keydown', close)
      window.removeEventListener('pointerdown', outside)
    }
  }, [open])
  const initials = session.user.name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
  const leave = () => {
    setOpen(false)
    void signOut().catch((err: unknown) => setError(err instanceof Error ? err.message : 'Sign out failed'))
  }
  return (
    <div className="profile-menu" ref={ref}>
      <button
        ref={button}
        type="button"
        className="profile-button"
        aria-label="Account"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-current={selected ? 'page' : undefined}
        onClick={() => setOpen(!open)}
      >
        {initials}
      </button>
      {open && (
        <div className={placement === 'down' ? 'profile-popup down' : 'profile-popup'} role="menu" aria-label="Account">
          <span className="profile-name">{session.user.name}</span>
          <span className="mute">{session.user.email}</span>
          <button
            role="menuitem"
            className="menu-item"
            onClick={() => { setOpen(false); onSettings() }}
          >
            {settingsLabel}
          </button>
          <button role="menuitem" className="menu-item" onClick={leave}>
            Sign out
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

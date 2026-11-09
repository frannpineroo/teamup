import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'
import { icons } from './ui'

export function MenuButton<T extends string>({ label, value, options, onChange, display }: {
  label: string
  value: T | T[]
  options: { id: T; label: string; hint?: ReactNode; disabled?: boolean }[]
  onChange(next: T | T[]): void
  display: string
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ top: 0, left: 0 })
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const multi = Array.isArray(value)
  const checked = (id: T) => Array.isArray(value) ? value.includes(id) : value === id
  const close = () => { setOpen(false); button.current?.focus() }
  const show = () => {
    const rect = button.current!.getBoundingClientRect()
    setPosition({ top: rect.bottom + 4, left: Math.max(8, Math.min(rect.left, window.innerWidth - 248)) })
    setOpen(true)
  }
  useEffect(() => {
    if (!open) return
    const selected = menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')
    ;(selected ?? menu.current?.querySelector<HTMLButtonElement>('button'))?.focus()
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        button.current?.focus()
      }
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', key)
    }
  }, [open])
  return (
    <>
      <Button
        ref={button}
        className="pill-chip"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => open ? close() : show()}
        onKeyDown={(event) => {
          if (['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault()
            show()
          }
        }}
      >
        {display}
        <span className="menu-chevron" aria-hidden>{icons.chevronDown}</span>
      </Button>
      {open && createPortal(
        <div
          ref={menu}
          className="menu-pop option-menu"
          role="menu"
          aria-label={label}
          style={position}
          onKeyDown={(event) => {
            if (event.key === 'Tab') { setOpen(false); return }
            if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])')]
            const current = items.indexOf(document.activeElement as HTMLButtonElement)
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
            items[next]?.focus()
          }}
        >
          {options.length === 0 && <span className="mute">No options</span>}
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              className="menu-item"
              role={multi ? 'menuitemcheckbox' : 'menuitemradio'}
              aria-checked={checked(option.id)}
              disabled={option.disabled}
              onClick={() => {
                if (Array.isArray(value)) {
                  onChange(checked(option.id) ? value.filter(id => id !== option.id) : [...value, option.id])
                } else {
                  onChange(option.id)
                  close()
                }
              }}
            >
              <span className="option-check" aria-hidden>{checked(option.id) && icons.check}</span>
              <span>{option.label}</span>
              {option.hint}
            </button>
          ))}
        </div>, document.body,
      )}
    </>
  )
}

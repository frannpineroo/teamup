import { useRef, useState } from 'react'
import { terminal } from '../../store/terminal'
import { CliMenu } from './CliMenu'

/** "+": the CLI menu, then a new terminal. */
export function NewTerminalButton({ className = 'icon-btn' }: { className?: string }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={className}
        aria-label="New terminal"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        +
      </button>
      {open && ref.current && (
        <CliMenu
          anchor={ref.current}
          onClose={() => setOpen(false)}
          onPick={(cli) => {
            setOpen(false)
            void terminal.openTab(cli)
          }}
        />
      )}
    </>
  )
}

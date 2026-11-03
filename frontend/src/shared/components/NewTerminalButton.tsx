import { useRef, useState } from 'react'
import { terminal } from '../../store/terminal'
import { currentWorktree } from '../../store/worktrees'
import { CliMenu } from './CliMenu'
import { Button } from './Button'

/** "+": the CLI menu, then a new terminal. */
export function NewTerminalButton({ className }: { className?: string }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        ref={ref}
        variant="ghost"
        size="sm"
        iconOnly
        className={className}
        aria-label="New terminal"
        aria-haspopup="menu"
        aria-expanded={open}
        icon="+"
        onClick={() => setOpen(!open)}
      />
      {open && ref.current && (
        <CliMenu
          anchor={ref.current}
          onClose={() => setOpen(false)}
          onPick={(cli) => {
            setOpen(false)
            void terminal.openTab(cli, 80, 24, undefined, undefined, currentWorktree())
          }}
        />
      )}
    </>
  )
}

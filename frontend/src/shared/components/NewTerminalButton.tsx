import { useRef, useState } from 'react'
import { OTHER_TERMINALS, terminal } from '../../store/terminal'
import { CliMenu } from './CliMenu'
import { Button } from './Button'

/** "+": the CLI menu, then a new terminal. */
export function NewTerminalButton({ group, className }: { group: string; className?: string }) {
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
            void terminal.openTab(cli, 80, 24, undefined, undefined, group && group !== OTHER_TERMINALS ? group : undefined)
          }}
        />
      )}
    </>
  )
}

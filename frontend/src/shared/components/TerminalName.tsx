import { useEffect, useRef, useState } from 'react'
import { terminal, type TerminalTab } from '../../store/terminal'

/** A terminal's name, or an input while renaming: Enter keeps it, Escape or blank drops it. */
export function TerminalName({ tab, editing, onDone }: { tab: TerminalTab; editing: boolean; onDone(): void }) {
  const [draft, setDraft] = useState(tab.name)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!editing) return
    setDraft(tab.name)
    input.current?.select()
  }, [editing, tab.name])
  if (!editing) {
    return (
      <span className="terminal-name" title={tab.name}>
        {tab.name}
      </span>
    )
  }
  return (
    <input
      ref={input}
      className="terminal-name-input"
      aria-label="Terminal name"
      value={draft}
      autoFocus
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={onDone}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') {
          terminal.rename(tab.id, draft)
          onDone()
        } else if (e.key === 'Escape') onDone()
      }}
    />
  )
}

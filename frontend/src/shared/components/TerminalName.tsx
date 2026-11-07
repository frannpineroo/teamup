import { useEffect, useRef, useState } from 'react'
import { terminal, type TerminalTab } from '../../store/terminal'

/** A terminal's name, or an input while renaming: Enter keeps it, Escape or blank drops it. */
export function TerminalName({ tab, title = tab.name, editing, onDone }: { tab: TerminalTab; title?: string; editing: boolean; onDone(): void }) {
  const [draft, setDraft] = useState(title)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!editing) return
    setDraft(title)
    input.current?.select()
  }, [editing, title])
  if (!editing) {
    return (
      <span className="terminal-name" title={title}>
        {title}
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

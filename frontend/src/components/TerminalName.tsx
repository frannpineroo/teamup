import { useEffect, useRef, useState } from 'react'
import { terminal, type TerminalTab } from '../store/terminal'

/** A terminal's name, or an input while renaming: Enter keeps it, Escape or blank drops it. */
export function TerminalName({ tab, editing, onDone }: { tab: TerminalTab; editing: boolean; onDone(): void }) {
  const [draft, setDraft] = useState(tab.title)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!editing) return
    setDraft(tab.title)
    input.current?.select()
  }, [editing, tab.title])
  if (!editing) {
    return (
      <span className="terminal-name" title={tab.title}>
        {tab.title}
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

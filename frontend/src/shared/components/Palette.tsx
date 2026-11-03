import { currentWorktree } from '../../store/worktrees'
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { client } from '../../client'
import { useDebounced } from '../../lib/useDebounced'
import { terminal } from '../../store/terminal'
import { useDomain } from '../../store/workspace'
import { Dialog } from './Dialog'

type Command = { id: string; label: string; run: () => void }

const QUERY_DEBOUNCE_MS = 120

/** ⌘K: open a terminal, create a task, send a message. Filtered as you type; arrows and
 * Enter run the highlighted one. Open terminal shows only where terminals are supported. */
export function Palette() {
  const { dispatch } = useDomain()
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const [terminals, setTerminals] = useState(false)
  const debounced = useDebounced(query, QUERY_DEBOUNCE_MS)

  useEffect(() => {
    let live = true
    void client.terminal.supported().then(
      (ok) => live && setTerminals(ok),
      () => {},
    )
    return () => {
      live = false
    }
  }, [])

  const commands = useMemo<Command[]>(
    () => [
      ...(terminals
        ? [
            {
              id: 'open-terminal',
              label: 'Open terminal',
              run: () => {
                dispatch({ type: 'set-palette', open: false })
                void terminal.openTab('', 80, 24, undefined, undefined, currentWorktree())
              },
            },
          ]
        : []),
      { id: 'create-task', label: 'Create task', run: () => dispatch({ type: 'set-prompt', prompt: 'create-task' }) },
      { id: 'send-message', label: 'Send message', run: () => dispatch({ type: 'set-prompt', prompt: 'send-message' }) },
    ],
    [terminals, dispatch],
  )

  const results = useMemo(() => {
    const q = debounced.trim().toLowerCase()
    return q ? commands.filter((c) => c.label.toLowerCase().includes(q)) : commands
  }, [commands, debounced])

  useEffect(() => {
    setCursor(0)
  }, [results])

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCursor(Math.min(results.length - 1, cursor + 1))
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCursor(Math.max(0, cursor - 1))
    }
    if (e.key === 'Enter' && results[cursor]) {
      e.preventDefault()
      results[cursor].run()
    }
  }

  return (
    <Dialog label="Command palette" backdropClass="palette-bg" boxClass="palette" onClose={() => dispatch({ type: 'set-palette', open: false })}>
      <input
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-results"
        aria-activedescendant={results[cursor] ? `palette-${results[cursor].id}` : undefined}
        aria-label="Search or run a command"
        placeholder="Search or run a command"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKey}
      />
      <div className="palette-list" id="palette-results" role="listbox" aria-label="Results">
        {results.length === 0 && <div className="empty">No matches</div>}
        {results.map((c, i) => (
          <button
            key={c.id}
            type="button"
            id={`palette-${c.id}`}
            role="option"
            aria-selected={i === cursor}
            tabIndex={-1}
            className={i === cursor ? 'on' : ''}
            onMouseEnter={() => setCursor(i)}
            onClick={c.run}
          >
            <span>{c.label}</span>
          </button>
        ))}
      </div>
    </Dialog>
  )
}

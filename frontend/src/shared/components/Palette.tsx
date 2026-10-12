import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { client } from '../../client'
import { walkFiles } from '../../lib/files'
import { useDebounced } from '../../lib/useDebounced'
import { useVirtualList } from '../../lib/virtual'
import { terminal } from '../../store/terminal'
import { useWorkspace } from '../../store/workspace'
import { Dialog } from './Dialog'

type Command = {
  id: string
  label: string
  hint?: string
  run: () => void
  group: string
  /** Lower-cased text the query is matched against, computed once when the palette opens. */
  haystack: string
}

type Row = { kind: 'group'; group: string } | { kind: 'command'; command: Command; position: number }

const GROUP_ROW = 28
const COMMAND_ROW = 34
const QUERY_DEBOUNCE_MS = 120

/** The command palette. It mounts when it opens, so the index of commands, files and tasks
 * is built once per opening (not on every workspace change), the query is debounced, and
 * only the visible results are rendered. */
export function Palette() {
  const { dispatch, workspace, channels, taskId, openTask, openFile, openPr, openView, openChannel } = useWorkspace()
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const debounced = useDebounced(query, QUERY_DEBOUNCE_MS)

  const [index] = useState<Command[]>(() => {
    const currentTask = workspace.tasks.find((t) => t.id === taskId) ?? workspace.tasks[0]
    const make = (c: Omit<Command, 'haystack'>): Command => ({ ...c, haystack: `${c.label} ${c.hint ?? ''}`.toLowerCase() })
    return [
      make({ id: 'create-task', label: 'Create task', group: 'Actions', run: () => dispatch({ type: 'set-prompt', prompt: 'create-task' }) }),
      make({ id: 'assign-person', label: 'Assign person', hint: currentTask?.title, group: 'Actions', run: () => dispatch({ type: 'set-prompt', prompt: 'assign-person' }) }),
      make({ id: 'assign-agent', label: 'Assign agent', hint: currentTask?.title, group: 'Actions', run: () => dispatch({ type: 'set-prompt', prompt: 'assign-agent' }) }),
      make({ id: 'start-agent', label: 'Start agent', group: 'Actions', run: () => dispatch({ type: 'set-prompt', prompt: 'start-agent' }) }),
      make({ id: 'message', label: 'Message teammate', group: 'Actions', run: () => dispatch({ type: 'set-prompt', prompt: 'message' }) }),
      make({ id: 'open-pr', label: 'Open PR', group: 'Actions', run: () => openPr(248) }),
      make({ id: 'activity', label: 'View activity', group: 'Actions', run: () => openView('activity') }),
      make({ id: 'new-group', label: 'New group', group: 'Actions', run: () => dispatch({ type: 'set-prompt', prompt: 'new-group' }) }),
      make({ id: 'switch', label: 'Switch project', group: 'Actions', run: () => dispatch({ type: 'set-prompt', prompt: 'switch-project' }) }),
      ...channels.map((c) =>
        make({ id: `channel-${c.id}`, label: `Go to ${c.title}`, hint: c.kind === 'general' ? 'channel' : 'group', group: 'Channels', run: () => openChannel(c.id) }),
      ),
      ...walkFiles(workspace.files).map((file) =>
        make({ id: `file-${file.path}`, label: file.name, hint: file.path, group: 'Files', run: () => openFile(file.path) }),
      ),
      ...workspace.tasks.map((task) =>
        make({ id: `task-${task.id}`, label: task.title, hint: task.status.replace('_', ' '), group: 'Tasks', run: () => openTask(task.id) }),
      ),
    ]
  })

  // Detection is async, so the terminal commands join the index once the CLIs are known.
  const [terminalCommands, setTerminalCommands] = useState<Command[]>([])
  useEffect(() => {
    let live = true
    void (async () => {
      if (!(await client.terminal.supported().catch(() => false))) return
      const { clis } = await client.terminal.clis().catch(() => ({ clis: [] }))
      const make = (id: string, label: string, cli: string): Command => ({
        id,
        label,
        group: 'Terminal',
        haystack: label.toLowerCase(),
        run: () => {
          dispatch({ type: 'set-palette', open: false })
          void terminal.openTab(cli)
        },
      })
      const commands = [
        ...clis.filter((c) => c.installed).map((c) => make(`terminal-${c.id}`, `New terminal: ${c.name}`, c.id)),
        make('terminal-shell', 'New terminal: Shell', ''),
      ]
      if (live) setTerminalCommands(commands)
    })()
    return () => {
      live = false
    }
    // dispatch is stable for the palette's lifetime; detection runs once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const results = useMemo(() => {
    // "Terminal" sits after "Actions" and before the channels, files and tasks.
    const actions = index.findIndex((c) => c.group !== 'Actions')
    const split = actions < 0 ? index.length : actions
    const all = [...index.slice(0, split), ...terminalCommands, ...index.slice(split)]
    const q = debounced.trim().toLowerCase()
    return q ? all.filter((c) => c.haystack.includes(q)) : all
  }, [index, terminalCommands, debounced])

  // Group headings are rows of their own so the whole list can be windowed.
  const { rows, rowOfPosition } = useMemo(() => {
    const rows: Row[] = []
    const rowOfPosition: number[] = []
    let group = ''
    results.forEach((command, position) => {
      if (command.group !== group) {
        group = command.group
        rows.push({ kind: 'group', group })
      }
      rowOfPosition.push(rows.length)
      rows.push({ kind: 'command', command, position })
    })
    return { rows, rowOfPosition }
  }, [results])

  useEffect(() => {
    setCursor(0)
  }, [results])

  const estimateSize = useCallback((i: number) => (rows[i].kind === 'group' ? GROUP_ROW : COMMAND_ROW), [rows])
  const getKey = useCallback((i: number) => {
    const row = rows[i]
    return row.kind === 'group' ? `group-${row.group}` : row.command.id
  }, [rows])
  const { listRef, items, totalSize, measure, scrollToIndex } = useVirtualList({ count: rows.length, estimateSize, getKey })

  const move = (next: number) => {
    setCursor(next)
    if (rowOfPosition[next] !== undefined) scrollToIndex(rowOfPosition[next])
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      move(Math.min(results.length - 1, cursor + 1))
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      move(Math.max(0, cursor - 1))
    }
    if (e.key === 'Enter' && results[cursor]) {
      e.preventDefault()
      results[cursor].run()
    }
  }

  return (
    <Dialog
      label="Command palette"
      backdropClass="palette-bg"
      boxClass="palette"
      onClose={() => dispatch({ type: 'set-palette', open: false })}
    >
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
      <div className="palette-list" id="palette-results" role="listbox" aria-label="Results" data-scroll-root>
        {results.length === 0 && <div className="empty">No matches</div>}
        <div ref={listRef} className="vlist" style={{ height: totalSize }}>
          {items.map(({ index: i, key, start }) => {
            const row = rows[i]
            return (
              <div key={key} className="vrow" style={{ top: start }} ref={measure(key)}>
                {row.kind === 'group' ? (
                  <div className="group-label">{row.group}</div>
                ) : (
                  <button
                    type="button"
                    id={`palette-${row.command.id}`}
                    role="option"
                    aria-selected={row.position === cursor}
                    tabIndex={-1}
                    className={row.position === cursor ? 'on' : ''}
                    onMouseEnter={() => setCursor(row.position)}
                    onClick={() => row.command.run()}
                  >
                    <span>{row.command.label}</span>
                    {row.command.hint && <span className="mute">{row.command.hint}</span>}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </Dialog>
  )
}

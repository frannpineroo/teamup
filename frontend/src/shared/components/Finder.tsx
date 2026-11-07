import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { client } from '../../client'
import type { Editor } from '../../client/types'
import { loadEditor, pickEditor } from '../../lib/editorPref'
import { tabTitle } from '../../lib/tabTitle'
import { activeWorktree, OTHER_TERMINALS, terminal, useTerminal } from '../../store/terminal'
import { useWorktrees } from '../../store/worktrees'
import { useWorkspace } from '../../store/workspace'
import { Dialog } from './Dialog'

type Group = 'Tasks' | 'Tabs' | 'Worktrees' | 'Files'
type Result = { id: string; group: Group; label: string; hint?: string; run: () => void }

const PER_GROUP = 8
const MAX_FILES = 50

/** Every word of the query must appear in the text, ignoring case. */
function matches(query: string, text: string): boolean {
  const haystack = text.toLowerCase()
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => haystack.includes(word))
}

/** ⌘P: jump to a task, a terminal tab, a worktree, or open a file of the selected worktree in
 * the editor. Arrows and Enter work like the command palette. */
export function Finder() {
  const { dispatch, workspace, openTask, openView, gitContextReady, toast } = useWorkspace()
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const [editors, setEditors] = useState<Editor[] | null>(null)
  const [files, setFiles] = useState<string[]>([])
  const tabs = useTerminal((s) => s.tabs)
  const known = useTerminal((s) => s.known)
  const selected = useTerminal(activeWorktree)
  const worktrees = useWorktrees()
  const close = () => dispatch({ type: 'set-finder', open: false })

  useEffect(() => {
    let live = true
    void client.editors.list().then(
      (list) => live && setEditors(list),
      () => live && setEditors([]),
    )
    return () => {
      live = false
    }
  }, [])

  // The bridge applies the selected worktree asynchronously; listing before it did would show
  // the previous worktree's files.
  const ready = gitContextReady === selected
  useEffect(() => {
    if (!ready) return
    let live = true
    setFiles([])
    void client.git.listFiles().then(
      (listing) => live && setFiles(listing.files),
      () => live && setFiles([]),
    )
    return () => {
      live = false
    }
  }, [ready, selected])

  const editor = editors ? pickEditor(loadEditor(), editors) : null

  const results = useMemo<Result[]>(() => {
    const nameOf = (path: string) => worktrees.find((w) => w.path === path)?.name
    const out: Result[] = []

    workspace.tasks
      .filter((t) => matches(query, t.title))
      .slice(0, PER_GROUP)
      .forEach((t) => out.push({ id: `task:${t.id}`, group: 'Tasks', label: t.title, run: () => { close(); openTask(t.id) } }))

    const tabRows: Result[] = []
    for (const tab of tabs) {
      const group = known.length === 0 ? '' : tab.worktree && known.includes(tab.worktree) ? tab.worktree : OTHER_TERMINALS
      const wtName = group === OTHER_TERMINALS ? 'Other terminals' : nameOf(group)
      const task = tab.taskId ? workspace.tasks.find((t) => t.id === tab.taskId)?.title : undefined
      const title = tabTitle(tab, wtName, task)
      if (matches(query, `${title} ${wtName ?? ''}`)) {
        tabRows.push({ id: `tab:${tab.id}`, group: 'Tabs', label: title, hint: wtName, run: () => { close(); terminal.select(tab.id) } })
      }
    }
    out.push(...tabRows.slice(0, PER_GROUP))

    worktrees
      .filter((w) => matches(query, `${w.name} ${w.branch}`))
      .slice(0, PER_GROUP)
      .forEach((w) => out.push({ id: `worktree:${w.path}`, group: 'Worktrees', label: w.name, hint: w.branch, run: () => { close(); terminal.selectWorktree(w.path); terminal.revealDesk() } }))

    if (editors) {
      if (!editor) {
        out.push({
          id: 'files:no-editor',
          group: 'Files',
          label: 'No editor found · Choose one in Settings',
          run: () => { close(); dispatch({ type: 'set-settings-section', section: 'editor' }); openView('settings') },
        })
      } else {
        files
          .filter((f) => matches(query, f))
          .slice(0, MAX_FILES)
          .forEach((f) => out.push({
            id: `file:${f}`,
            group: 'Files',
            label: f,
            run: () => {
              close()
              client.editors.open(editor.id, f).catch((err) => toast(err instanceof Error ? err.message : 'Could not open the file'))
            },
          }))
      }
    }
    return out
  }, [query, workspace.tasks, tabs, known, worktrees, editors, editor, files])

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

  const groups = (['Tasks', 'Tabs', 'Worktrees', 'Files'] as Group[]).filter((g) => results.some((r) => r.group === g))

  return (
    <Dialog label="Finder" backdropClass="palette-bg" boxClass="palette" onClose={close}>
      <input
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="finder-results"
        aria-activedescendant={results[cursor] ? `finder-${results[cursor].id}` : undefined}
        aria-label="Search tasks, tabs, worktrees and files"
        placeholder="Search tasks, tabs, worktrees and files"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKey}
      />
      <div className="palette-list" id="finder-results" role="listbox" aria-label="Results">
        {results.length === 0 && <div className="empty">No matches</div>}
        {groups.map((g) => (
          <div key={g} role="group" aria-label={g}>
            <div className="palette-group" aria-hidden="true">{g}</div>
            {results.map((r, i) => r.group !== g ? null : (
              <button
                key={r.id}
                type="button"
                id={`finder-${r.id}`}
                role="option"
                aria-selected={i === cursor}
                tabIndex={-1}
                className={i === cursor ? 'on' : ''}
                onMouseEnter={() => setCursor(i)}
                onClick={r.run}
              >
                <span>{r.label}</span>
                {r.hint && <span className="mute">{r.hint}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
    </Dialog>
  )
}

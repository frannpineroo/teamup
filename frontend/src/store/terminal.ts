/**
 * Terminal state: tabs, the active one, where they are listed and a reveal counter. It lives
 * outside WorkspaceProvider on purpose: terminal traffic must never re-render the workspace.
 * The terminal's output does not come through here at all; it goes from the client straight
 * to xterm.
 */
import { useSyncExternalStore } from 'react'
import { client } from '../client'
import type { TerminalInfo, TerminalTask } from '../client/types'
import { loadTerminalLayout, saveTerminalLayout, type TerminalLayout } from '../lib/terminalLayout'

/** `title` is the bridge's ("#12 · Claude Code"), which presence reads; `name` is what the
 * UI shows and renaming changes. Renaming is local, so it never reaches presence. */
export type TerminalTab = TerminalInfo & { name: string }
export type TerminalState = {
  tabs: TerminalTab[]
  activeId: string | null
  layout: TerminalLayout
  /** Bumped whenever a terminal should come into view; the shell then shows Desk. */
  reveal: number
  error: { message: string; cli: string; task?: TerminalTask; name?: string } | null
}

const initial = (): TerminalState => ({ tabs: [], activeId: null, layout: loadTerminalLayout(), reveal: 0, error: null })

let state: TerminalState = initial()
const listeners = new Set<() => void>()

function set(next: Partial<TerminalState>) {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useTerminal<T>(select: (s: TerminalState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

/** Task tabs in opening order, one "taskId\ttitle" per line. A string, so selecting it
 * re-renders only when the set changes, never on terminal output. */
export function liveTaskTabs(s: TerminalState): string {
  return s.tabs
    .filter((t) => t.taskId)
    .map((t) => `${t.taskId}\t${t.title}`)
    .join('\n')
}

/** Open tabs; a tab leaves the list as soon as its program ends. */
export function liveTabCount(s: TerminalState): number {
  return s.tabs.length
}

export function resetTerminalStore() {
  state = initial()
  for (const l of listeners) l()
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Could not start the terminal')

/** The tab that becomes active when `id` leaves: the previous one, else the next. */
function after(id: string): string | null {
  if (state.activeId !== id) return state.activeId
  const index = state.tabs.findIndex((t) => t.id === id)
  const rest = state.tabs.filter((t) => t.id !== id)
  return rest[Math.max(0, index - 1)]?.id ?? null
}

export const terminal = {
  getState: () => state,

  async openTab(cli: string, cols = 80, rows = 24, task?: TerminalTask, name?: string) {
    try {
      const info = await client.terminal.open(cli, cols, rows, task)
      const tab = { ...info, name: name?.trim() || info.title }
      set({ tabs: [...state.tabs, tab], activeId: tab.id, error: null, reveal: state.reveal + 1 })
    } catch (err) {
      set({ error: { message: messageOf(err), cli, task, name }, reveal: state.reveal + 1 })
    }
  },

  async retry() {
    const err = state.error
    if (err) await terminal.openTab(err.cli, 80, 24, err.task, err.name)
  },

  /** Brings up the tab of a task, if there is one. */
  focusTask(taskId: string): boolean {
    const tab = [...state.tabs].reverse().find((t) => t.taskId === taskId)
    if (!tab) return false
    set({ activeId: tab.id, reveal: state.reveal + 1 })
    return true
  },

  select(id: string) {
    set({ activeId: id, reveal: state.reveal + 1 })
  },

  rename(id: string, title: string) {
    const next = title.trim()
    if (!next) return
    set({ tabs: state.tabs.map((t) => (t.id === id ? { ...t, name: next } : t)) })
  },

  /** The program in the tab ended: the tab goes away, like a closed browser tab. */
  exited(id: string) {
    if (!state.tabs.some((t) => t.id === id)) return
    set({ activeId: after(id), tabs: state.tabs.filter((t) => t.id !== id) })
    void client.terminal.close(id).catch(() => {})
  },

  dismissError() {
    set({ error: null })
  },

  async closeTab(id: string) {
    if (!state.tabs.some((t) => t.id === id)) return
    set({ activeId: after(id), tabs: state.tabs.filter((t) => t.id !== id) })
    await client.terminal.close(id).catch(() => {})
  },

  /** Closes every tab: leaving a project ends its terminals. */
  async closeAll() {
    const ids = state.tabs.map((t) => t.id)
    set({ tabs: [], activeId: null, error: null })
    await Promise.all(ids.map((id) => client.terminal.close(id).catch(() => {})))
  },

  setLayout(layout: TerminalLayout) {
    saveTerminalLayout(layout)
    set({ layout })
  },
}

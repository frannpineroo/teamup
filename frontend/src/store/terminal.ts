/**
 * Terminal state: tabs, the active one and a reveal counter. It lives
 * outside WorkspaceProvider on purpose: terminal traffic must never re-render the workspace.
 * The terminal's output does not come through here at all; it goes from the client straight
 * to xterm.
 */
import { useSyncExternalStore } from 'react'
import { client } from '../client'
import type { TerminalInfo, TerminalTask } from '../client/types'
import { windowFocused } from '../lib/windowFocused'

/** `title` is the bridge's ("#12 · Claude Code"), which presence reads; `name` is what the
 * UI shows and renaming changes. Renaming is local, so it never reaches presence. */
export type TerminalTab = TerminalInfo & { name: string }
export type TerminalState = {
  tabs: TerminalTab[]
  activeId: string | null
  /** Bumped whenever a terminal should come into view; the shell then shows Desk. */
  reveal: number
  error: { message: string; cli: string; task?: TerminalTask; name?: string; worktree?: string } | null
  /** Tabs whose agent is waiting and that the user has not looked at since. */
  waiting: string[]
  /** A terminal is on screen, not another view or Home's Start. */
  deskVisible: boolean
}

const initial = (): TerminalState => ({ tabs: [], activeId: null, reveal: 0, error: null, waiting: [], deskVisible: false })

let state: TerminalState = initial()
const listeners = new Set<() => void>()

/** True while the user is looking at this tab: the window is in front and it is on screen. */
export function lookingAt(s: TerminalState, id: string | null): boolean {
  return id !== null && id === s.activeId && s.deskVisible && windowFocused()
}

/** Every change goes through here, so a tab that comes into view loses its mark however it
 * got there: picked, the tab before it closed, back from another view or another app. */
function set(next: Partial<TerminalState>) {
  state = { ...state, ...next }
  if (lookingAt(state, state.activeId)) state = { ...state, waiting: without(state.activeId) }
  for (const l of listeners) l()
}

/** `waiting` minus a tab, the same array when it has no mark so its selectors do not re-render. */
function without(id: string | null): string[] {
  return state.waiting.includes(id ?? '') ? state.waiting.filter((w) => w !== id) : state.waiting
}

export function subscribeTerminal(l: () => void) {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function useTerminal<T>(select: (s: TerminalState) => T): T {
  return useSyncExternalStore(subscribeTerminal, () => select(state))
}

/** Task tabs in opening order, one "taskId\ttitle" per line. A string, so selecting it
 * re-renders only when the set changes, never on terminal output. */
export function liveTaskTabs(s: TerminalState): string {
  return s.tabs
    .filter((t) => t.taskId)
    .map((t) => `${t.taskId}\t${t.title}`)
    .join('\n')
}

/** The worktree of the active tab, the git context; '' without one. A string, so selecting it
 * re-renders only when it changes, never on terminal output. */
export function activeWorktree(s: TerminalState): string {
  return s.tabs.find((t) => t.id === s.activeId)?.worktree ?? ''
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

  /** `worktree` is the folder to open in; omitted, the clone itself. */
  async openTab(cli: string, cols = 80, rows = 24, task?: TerminalTask, name?: string, worktree?: string) {
    try {
      const info = await (worktree
        ? client.terminal.open(cli, cols, rows, task, worktree)
        : client.terminal.open(cli, cols, rows, task))
      const tab = { ...info, name: name?.trim() || info.title }
      set({ tabs: [...state.tabs, tab], activeId: tab.id, error: null, reveal: state.reveal + 1 })
    } catch (err) {
      set({ error: { message: messageOf(err), cli, task, name, worktree }, reveal: state.reveal + 1 })
    }
  },

  async retry() {
    const err = state.error
    if (err) await terminal.openTab(err.cli, 80, 24, err.task, err.name, err.worktree)
  },

  /** Brings up the tab of a task, if there is one. */
  focusTask(taskId: string): boolean {
    const tab = [...state.tabs].reverse().find((t) => t.taskId === taskId)
    if (!tab) return false
    set({ activeId: tab.id, reveal: state.reveal + 1, waiting: without(tab.id) })
    return true
  },

  select(id: string) {
    set({ activeId: id, reveal: state.reveal + 1, waiting: without(id) })
  },

  markWaiting(id: string) {
    if (!state.waiting.includes(id)) set({ waiting: [...state.waiting, id] })
  },

  /** The user wrote to the tab. Called on every key, so it does nothing without a mark. */
  typed(id: string) {
    if (state.waiting.includes(id)) set({ waiting: without(id) })
  },

  setDeskVisible(deskVisible: boolean) {
    if (state.deskVisible !== deskVisible) set({ deskVisible })
  },

  /** The window came to the front: the tab on screen may have a mark to clear. */
  windowFocused() {
    set({})
  },

  rename(id: string, title: string) {
    const next = title.trim()
    if (!next) return
    set({ tabs: state.tabs.map((t) => (t.id === id ? { ...t, name: next } : t)) })
  },

  /** The program in the tab ended: the tab goes away, like a closed browser tab. */
  exited(id: string) {
    if (!state.tabs.some((t) => t.id === id)) return
    set({ activeId: after(id), tabs: state.tabs.filter((t) => t.id !== id), waiting: without(id) })
    void client.terminal.close(id).catch(() => {})
  },

  dismissError() {
    set({ error: null })
  },

  async closeTab(id: string) {
    if (!state.tabs.some((t) => t.id === id)) return
    set({ activeId: after(id), tabs: state.tabs.filter((t) => t.id !== id), waiting: without(id) })
    await client.terminal.close(id).catch(() => {})
  },

  /** Closes every tab: leaving a project ends its terminals. */
  async closeAll() {
    const ids = state.tabs.map((t) => t.id)
    set({ tabs: [], activeId: null, error: null, waiting: [] })
    await Promise.all(ids.map((id) => client.terminal.close(id).catch(() => {})))
  },
}

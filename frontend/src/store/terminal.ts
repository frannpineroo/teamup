/**
 * Terminal panel state: tabs, the active one, the panel mode and height. It lives outside
 * WorkspaceProvider on purpose: terminal traffic must never re-render the workspace. The
 * terminal's output does not come through here at all; it goes from the client straight
 * to xterm.
 */
import { useSyncExternalStore } from 'react'
import { client } from '../client'
import type { TerminalInfo, TerminalTask } from '../client/types'
import { loadTerminalHeight, MIN_TERMINAL_HEIGHT, saveTerminalHeight } from '../lib/terminalPref'

export type TerminalTab = TerminalInfo & { exited: number | null }
export type PanelMode = 'open' | 'collapsed' | 'maximized'
export type TerminalState = {
  tabs: TerminalTab[]
  activeId: string | null
  mode: PanelMode
  height: number
  error: { message: string; cli: string; task?: TerminalTask } | null
}

const initial = (): TerminalState => ({ tabs: [], activeId: null, mode: 'collapsed', height: loadTerminalHeight(), error: null })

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

/** Live task tabs in opening order, one "taskId\ttitle" per line. A string, so selecting it
 * re-renders only when the set changes, never on terminal output. */
export function liveTaskTabs(s: TerminalState): string {
  return s.tabs
    .filter((t) => t.taskId && t.exited === null)
    .map((t) => `${t.taskId}\t${t.title}`)
    .join('\n')
}

/** Tabs whose process is still running. */
export function liveTabCount(s: TerminalState): number {
  return s.tabs.filter((t) => t.exited === null).length
}

export function resetTerminalStore() {
  state = initial()
  for (const l of listeners) l()
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Could not start the terminal')

export const terminal = {
  getState: () => state,

  async openTab(cli: string, cols = 80, rows = 24, task?: TerminalTask) {
    try {
      const info = await client.terminal.open(cli, cols, rows, task)
      set({ tabs: [...state.tabs, { ...info, exited: null }], activeId: info.id, error: null, mode: state.mode === 'maximized' ? 'maximized' : 'open' })
    } catch (err) {
      set({ error: { message: messageOf(err), cli, task }, mode: state.mode === 'collapsed' ? 'open' : state.mode })
    }
  },

  async retry() {
    const err = state.error
    if (err) await terminal.openTab(err.cli, 80, 24, err.task)
  },

  /** Brings up the live tab of a task, if there is one. */
  focusTask(taskId: string): boolean {
    const tab = [...state.tabs].reverse().find((t) => t.taskId === taskId && t.exited === null)
    if (!tab) return false
    set({ activeId: tab.id, mode: state.mode === 'maximized' ? 'maximized' : 'open' })
    return true
  },

  dismissError() {
    set({ error: null })
  },

  async closeTab(id: string) {
    const index = state.tabs.findIndex((t) => t.id === id)
    if (index < 0) return
    const tabs = state.tabs.filter((t) => t.id !== id)
    const activeId = state.activeId === id ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? null) : state.activeId
    set({ tabs, activeId })
    await client.terminal.close(id).catch(() => {})
  },

  /** Closes every tab: leaving a project ends its terminals. */
  async closeAll() {
    const ids = state.tabs.map((t) => t.id)
    set({ tabs: [], activeId: null, error: null, mode: 'collapsed' })
    await Promise.all(ids.map((id) => client.terminal.close(id).catch(() => {})))
  },

  select(id: string) {
    set({ activeId: id })
  },

  markExited(id: string, code: number) {
    set({ tabs: state.tabs.map((t) => (t.id === id ? { ...t, exited: code, active: false } : t)) })
  },

  setMode(mode: PanelMode) {
    set({ mode })
  },

  toggle() {
    set({ mode: state.mode === 'collapsed' ? 'open' : 'collapsed' })
  },

  setHeight(px: number) {
    const max = Math.max(MIN_TERMINAL_HEIGHT, Math.floor(window.innerHeight * 0.8))
    const height = Math.min(max, Math.max(MIN_TERMINAL_HEIGHT, px))
    saveTerminalHeight(height)
    set({ height })
  },
}

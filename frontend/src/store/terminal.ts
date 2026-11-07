/**
 * Terminal state: tabs, the active one and a reveal counter. It lives
 * outside WorkspaceProvider on purpose: terminal traffic must never re-render the workspace.
 * The terminal's output does not come through here at all; it goes from the client straight
 * to xterm.
 */
import { useSyncExternalStore } from 'react'
import { client } from '../client'
import type { TerminalInfo, TerminalTask } from '../client/types'
import { paneIds, removePane, setSplitRatio, splitPane, type PaneNode } from '../lib/panes'
import { windowFocused } from '../lib/windowFocused'

export const OTHER_TERMINALS = 'other'
/** The task title is local metadata used to distinguish automatic from custom names. */
type TaskInput = TerminalTask & { title?: string }
/** `title` is the bridge's ("#12 · Claude Code"), which presence reads; `name` is what the
 * UI shows and renaming changes. Renaming is local, so it never reaches presence. */
export type TerminalTab = TerminalInfo & { name: string; named: boolean }
export type TabLayout = { id: string; worktree: string; root: PaneNode; focus: string }
export type TerminalState = {
  tabs: TerminalTab[]
  layouts: TabLayout[]
  known: string[]
  selected: string
  activeBy: Record<string, string>
  activeId: string | null
  /** Bumped whenever a terminal should come into view; the shell then shows Desk. */
  newTab: number
  reveal: number
  error: { message: string; cli: string; task?: TaskInput; name?: string; worktree?: string } | null
  /** Tabs whose agent is waiting and that the user has not looked at since. */
  waiting: string[]
  /** A terminal is on screen, not another view or Home's Start. */
  deskVisible: boolean
}

const initial = (): TerminalState => ({ tabs: [], layouts: [], known: [], selected: '', activeBy: {}, activeId: null, reveal: 0, newTab: 0, error: null, waiting: [], deskVisible: false })

let state: TerminalState = initial()
const listeners = new Set<() => void>()

/** True while the user is looking at this tab: the window is in front and it is on screen. */
export function lookingAt(s: TerminalState, id: string | null): boolean {
  return id !== null && visiblePanes(s).includes(id) && s.deskVisible && windowFocused()
}

/** Every change goes through here, so a tab that comes into view loses its mark however it
 * got there: picked, the tab before it closed, back from another view or another app. */
function set(next: Partial<TerminalState>) {
  state = { ...state, ...next }
  state.activeId = activeLayout(state)?.focus ?? null
  if (state.deskVisible && windowFocused()) {
    const visible = visiblePanes(state)
    if (state.waiting.some((id) => visible.includes(id))) state = { ...state, waiting: state.waiting.filter((id) => !visible.includes(id)) }
  }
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

/** A project without a clone and Home share one group. Unknown folders stay separate. */
export function groupOf(s: TerminalState, worktree?: string): string {
  if (s.known.length === 0) return ''
  return worktree && s.known.includes(worktree) ? worktree : OTHER_TERMINALS
}

export function groupLayouts(s: TerminalState, group: string): TabLayout[] {
  return s.layouts.filter((l) => groupOf(s, l.worktree) === group)
}

export function activeLayout(s: TerminalState): TabLayout | undefined {
  return s.layouts.find((l) => l.id === s.activeBy[s.selected] && groupOf(s, l.worktree) === s.selected)
}

export function visiblePanes(s: TerminalState): string[] {
  const layout = activeLayout(s)
  return layout ? paneIds(layout.root) : []
}

export const groupWaiting = (group: string) => (s: TerminalState): boolean =>
  groupLayouts(s, group).some((l) => paneIds(l.root).some((id) => s.waiting.includes(id)))

/** The selected worktree is the git context, including when it has no tabs. */
export function activeWorktree(s: TerminalState): string {
  return s.selected === OTHER_TERMINALS ? '' : s.selected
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

/** Remove a layout, choosing its previous neighbor only within the same group. */
function removeLayout(id: string) {
  const layout = state.layouts.find((l) => l.id === id)
  if (!layout) return
  const group = groupOf(state, layout.worktree)
  const siblings = groupLayouts(state, group)
  const index = siblings.findIndex((l) => l.id === id)
  const rest = siblings.filter((l) => l.id !== id)
  const activeBy = { ...state.activeBy }
  if (activeBy[group] === id) {
    const next = rest[Math.max(0, index - 1)]
    if (next) activeBy[group] = next.id
    else delete activeBy[group]
  }
  const ids = paneIds(layout.root)
  const selected = state.selected === OTHER_TERMINALS && group === OTHER_TERMINALS && rest.length === 0
    ? state.known[0] ?? '' : state.selected
  set({
    layouts: state.layouts.filter((l) => l.id !== id),
    tabs: state.tabs.filter((t) => !ids.includes(t.id)),
    waiting: state.waiting.filter((w) => !ids.includes(w)),
    activeBy,
    selected,
  })
}

/** A finished session only removes its leaf; background exits never change the selection. */
function removeSession(id: string) {
  const layout = state.layouts.find((l) => paneIds(l.root).includes(id))
  if (!layout) return
  const root = removePane(layout.root, id)
  if (!root) { removeLayout(layout.id); return }
  set({
    tabs: state.tabs.filter((t) => t.id !== id),
    layouts: state.layouts.map((l) => l.id === layout.id
      ? { ...l, root, focus: l.focus === id ? paneIds(root)[0] : l.focus } : l),
    waiting: without(id),
  })
}

export const terminal = {
  getState: () => state,

  /** `worktree` is the folder to open in; omitted, the clone itself. */
  async openTab(cli: string, cols = 80, rows = 24, task?: TaskInput, name?: string, worktree?: string) {
    try {
      const info = await (worktree
        ? client.terminal.open(cli, cols, rows, task, worktree)
        : client.terminal.open(cli, cols, rows, task))
      const explicit = name?.trim()
      const tab = { ...info, name: explicit || info.title, named: Boolean(explicit && explicit !== task?.title) }
      const layout: TabLayout = { id: `tab-${tab.id}`, worktree: tab.worktree ?? '', root: { kind: 'pane', id: tab.id }, focus: tab.id }
      const selected = groupOf(state, layout.worktree)
      set({ tabs: [...state.tabs, tab], layouts: [...state.layouts, layout], selected,
        activeBy: { ...state.activeBy, [selected]: layout.id }, error: null, reveal: state.reveal + 1 })
    } catch (err) {
      set({ error: { message: messageOf(err), cli, task, name, worktree }, reveal: state.reveal + 1 })
    }
  },

  async split(dir: 'row' | 'column', target?: string, cols = 80, rows = 24) {
    const layout = activeLayout(state)
    if (!layout) {
      if (!target) await terminal.openTab('', cols, rows, undefined, undefined, activeWorktree(state))
      return
    }
    const id = target ?? layout.focus
    if (!paneIds(layout.root).includes(id)) return
    try {
      const info = await (layout.worktree
        ? client.terminal.open('', cols, rows, undefined, layout.worktree)
        : client.terminal.open('', cols, rows, undefined))
      // The target may have exited while the bridge was starting the new shell.
      const current = state.layouts.find((l) => l.id === layout.id)
      if (!current || !paneIds(current.root).includes(id)) {
        await client.terminal.close(info.id).catch(() => {})
        return
      }
      const tab = { ...info, name: info.title, named: false }
      set({ tabs: [...state.tabs, tab], layouts: state.layouts.map((l) => l.id === current.id
        ? { ...l, root: splitPane(l.root, id, dir, tab.id, `split-${tab.id}`), focus: tab.id } : l),
        error: null, reveal: state.reveal + 1 })
    } catch (err) {
      set({ error: { message: messageOf(err), cli: '', worktree: layout.worktree }, reveal: state.reveal + 1 })
    }
  },

  focusPane(sessionId: string) {
    const layout = activeLayout(state)
    if (!layout || !paneIds(layout.root).includes(sessionId)) return
    set({ layouts: state.layouts.map((l) => l.id === layout.id ? { ...l, focus: sessionId } : l) })
  },

  setRatio(layoutId: string, splitId: string, ratio: number) {
    set({ layouts: state.layouts.map((l) => l.id === layoutId ? { ...l, root: setSplitRatio(l.root, splitId, ratio) } : l) })
  },

  async retry() {
    const err = state.error
    if (err) await terminal.openTab(err.cli, 80, 24, err.task, err.name, err.worktree)
  },

  setWorktrees(list: { path: string; main: boolean }[]) {
    const known = [...list.filter((w) => w.main), ...list.filter((w) => !w.main)].map((w) => w.path)
    const next = { ...state, known }
    const activeBy: Record<string, string> = {}
    for (const layout of state.layouts) {
      const group = groupOf(next, layout.worktree)
      if (!activeBy[group] || state.activeBy[group] === layout.id) activeBy[group] = layout.id
    }
    let selected = state.selected
    if (known.length === 0) selected = ''
    else if (!known.includes(selected) && !(selected === OTHER_TERMINALS && activeBy[OTHER_TERMINALS])) selected = known[0]
    set({ known, selected, activeBy })
  },

  selectWorktree(group: string) {
    if (group !== '' && !state.known.includes(group) && !(group === OTHER_TERMINALS && groupLayouts(state, group).length)) return
    if (group === '' && state.known.length) return
    set({ selected: group })
  },

  goToTab(n: number) {
    const layout = groupLayouts(state, state.selected)[n - 1]
    if (layout) terminal.selectTab(layout.id)
  },

  stepTab(delta: 1 | -1) {
    const layouts = groupLayouts(state, state.selected)
    if (!layouts.length) return
    const index = layouts.findIndex((l) => l.id === state.activeBy[state.selected])
    terminal.selectTab(layouts[(index + delta + layouts.length) % layouts.length].id)
  },

  async closeGroup(group: string) {
    const ids = groupLayouts(state, group).map((l) => l.id)
    await Promise.all(ids.map((id) => terminal.closeLayout(id)))
  },

  requestNewTab() {
    set({ newTab: state.newTab + 1 })
    terminal.revealDesk()
  },

  revealDesk() {
    set({ reveal: state.reveal + 1 })
  },

  select(id: string) {
    const layout = state.layouts.find((l) => paneIds(l.root).includes(id))
    if (!layout) return
    const selected = groupOf(state, layout.worktree)
    set({ selected, layouts: state.layouts.map((l) => l.id === layout.id ? { ...l, focus: id } : l),
      activeBy: { ...state.activeBy, [selected]: layout.id }, reveal: state.reveal + 1, waiting: without(id) })
  },

  selectTab(id: string) {
    const layout = groupLayouts(state, state.selected).find((l) => l.id === id)
    if (layout) terminal.select(layout.focus)
  },

  moveTab(layoutId: string, toIndex: number) {
    const layout = state.layouts.find((l) => l.id === layoutId)
    if (!layout) return
    const group = groupOf(state, layout.worktree)
    const siblings = groupLayouts(state, group)
    const from = siblings.findIndex((l) => l.id === layoutId)
    siblings.splice(from, 1)
    siblings.splice(Math.max(0, Math.min(siblings.length, toIndex)), 0, layout)
    let index = 0
    set({ layouts: state.layouts.map((l) => groupOf(state, l.worktree) === group ? siblings[index++] : l) })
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
    set({ tabs: state.tabs.map((t) => (t.id === id ? { ...t, name: next, named: true } : t)) })
  },

  /** The program in the tab ended: the tab goes away, like a closed browser tab. */
  exited(id: string) {
    if (!state.tabs.some((t) => t.id === id)) return
    removeSession(id)
    void client.terminal.close(id).catch(() => {})
  },

  dismissError() {
    set({ error: null })
  },

  async closeSession(id: string) {
    if (!state.tabs.some((t) => t.id === id)) return
    removeSession(id)
    await client.terminal.close(id).catch(() => {})
  },

  async closeLayout(id: string) {
    const layout = state.layouts.find((l) => l.id === id)
    if (!layout) return
    const ids = paneIds(layout.root)
    removeLayout(id)
    await Promise.all(ids.map((sessionId) => client.terminal.close(sessionId).catch(() => {})))
  },

  /** Closes every tab: leaving a project ends its terminals. */
  async closeAll() {
    const ids = state.tabs.map((t) => t.id)
    set({ tabs: [], layouts: [], activeBy: {}, selected: '', error: null, waiting: [] })
    await Promise.all(ids.map((id) => client.terminal.close(id).catch(() => {})))
  },
}

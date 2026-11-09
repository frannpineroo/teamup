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
export type TerminalTab = TerminalInfo & { name: string; named: boolean; project: string; openedAt: number; session?: string }
export type TabLayout = { id: string; worktree: string; root: PaneNode; focus: string }
export type ProjectView = { layouts: TabLayout[]; known: string[]; selected: string; activeBy: Record<string, string> }
export type TerminalState = {
  project: string
  views: Record<string, ProjectView>
  agentStates: Record<string, 'working' | 'waiting'>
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

const initial = (): TerminalState => ({ project: '', views: {}, agentStates: {}, tabs: [], layouts: [], known: [], selected: '', activeBy: {}, activeId: null, reveal: 0, newTab: 0, error: null, waiting: [], deskVisible: false })

let state: TerminalState = initial()
const listeners = new Set<() => void>()
/** Sign-out and leaving a project bump these, so an open still in flight knows it is stale. */
let epoch = 0
const projectEpochs = new Map<string, number>()
/** Exit is watched from the moment a tab exists, not from when its xterm first mounts. */
const exitWatch = new Map<string, () => void>()
function watchExit(id: string) {
  if (!exitWatch.has(id)) exitWatch.set(id, client.terminal.onExit(id, () => queueMicrotask(() => terminal.exited(id))))
}
function syncExitWatch() {
  if (exitWatch.size === 0) return
  const ids = new Set(state.tabs.map((t) => t.id))
  for (const [id, off] of exitWatch) if (!ids.has(id)) { exitWatch.delete(id); off() }
}

/** True while the user is looking at this tab: the window is in front and it is on screen. */
export function lookingAt(s: TerminalState, id: string | null): boolean {
  return id !== null && visiblePanes(s).includes(id) && s.deskVisible && windowFocused()
}

/** Every change goes through here, so a tab that comes into view loses its mark however it
 * got there: picked, the tab before it closed, back from another view or another app. */
function set(next: Partial<TerminalState>, mirror = true) {
  state = { ...state, ...next }
  if (mirror) state.views = { ...state.views, [state.project]: viewOf(state) }
  state.activeId = activeLayout(state)?.focus ?? null
  if (state.deskVisible && windowFocused()) {
    const visible = visiblePanes(state)
    if (state.waiting.some((id) => visible.includes(id))) state = { ...state, waiting: state.waiting.filter((id) => !visible.includes(id)) }
  }
  syncExitWatch()
  for (const l of listeners) l()
}

const emptyView = (): ProjectView => ({ layouts: [], known: [], selected: '', activeBy: {} })
const viewOf = (s: ProjectView): ProjectView => ({ layouts: s.layouts, known: s.known, selected: s.selected, activeBy: s.activeBy })
function inProject(project: string): TerminalState {
  return project === state.project ? state : { ...state, ...(state.views[project] ?? emptyView()), project }
}
/** Update a project's view without changing which project is on screen. */
function setFor(project: string, next: Partial<TerminalState>) {
  const { layouts, known, selected, activeBy, ...global } = next
  const view = { ...viewOf(inProject(project)),
    ...(layouts !== undefined ? { layouts } : {}), ...(known !== undefined ? { known } : {}),
    ...(selected !== undefined ? { selected } : {}), ...(activeBy !== undefined ? { activeBy } : {}) }
  set({ ...global, views: { ...state.views, [project]: view }, ...(project === state.project ? view : {}) })
}
function projectOfSession(id: string): string | undefined {
  return state.tabs.find((t) => t.id === id)?.project
}
function projectOfLayout(id: string): string | undefined {
  return Object.keys(state.views).find((key) => state.views[key].layouts.some((l) => l.id === id))
}
const withoutStates = (ids: string[]) => Object.fromEntries(Object.entries(state.agentStates).filter(([id]) => !ids.includes(id)))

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
  epoch++
  projectEpochs.clear()
  for (const off of exitWatch.values()) off()
  exitWatch.clear()
  state = initial()
  for (const l of listeners) l()
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Could not start the terminal')

/** Remove a layout, choosing its previous neighbor only within the same group. */
function removeLayout(id: string) {
  const project = projectOfLayout(id)
  if (project === undefined) return
  const local = inProject(project)
  const layout = local.layouts.find((l) => l.id === id)
  if (!layout) return
  const group = groupOf(local, layout.worktree)
  const siblings = groupLayouts(local, group)
  const index = siblings.findIndex((l) => l.id === id)
  const rest = siblings.filter((l) => l.id !== id)
  const activeBy = { ...local.activeBy }
  if (activeBy[group] === id) {
    const next = rest[Math.max(0, index - 1)]
    if (next) activeBy[group] = next.id
    else delete activeBy[group]
  }
  const ids = paneIds(layout.root)
  const selected = local.selected === OTHER_TERMINALS && group === OTHER_TERMINALS && rest.length === 0
    ? local.known[0] ?? '' : local.selected
  setFor(project, {
    layouts: local.layouts.filter((l) => l.id !== id),
    tabs: state.tabs.filter((t) => !ids.includes(t.id)),
    waiting: state.waiting.filter((w) => !ids.includes(w)),
    agentStates: withoutStates(ids),
    activeBy,
    selected,
  })
}

/** A finished session only removes its leaf; background exits never change the selection. */
function removeSession(id: string) {
  const project = projectOfSession(id)
  if (project === undefined) return
  const local = inProject(project)
  const layout = local.layouts.find((l) => paneIds(l.root).includes(id))
  if (!layout) return
  const root = removePane(layout.root, id)
  if (!root) { removeLayout(layout.id); return }
  setFor(project, {
    tabs: state.tabs.filter((t) => t.id !== id),
    layouts: local.layouts.map((l) => l.id === layout.id
      ? { ...l, root, focus: l.focus === id ? paneIds(root)[0] : l.focus } : l),
    waiting: without(id),
    agentStates: withoutStates([id]),
  })
}

export const terminal = {
  getState: () => state,

  /** True until sign-out or until `project` (when given) is left; checked after every await
   * that opens a PTY, so a late result never resurrects a closed project. */
  lease(project?: string): () => boolean {
    const start = epoch, local = project === undefined ? 0 : projectEpochs.get(project) ?? 0
    return () => epoch === start && (project === undefined || (projectEpochs.get(project) ?? 0) === local)
  },

  setProject(project: string) {
    if (project === state.project) return
    set({ project, ...(state.views[project] ?? emptyView()), error: null })
  },

  addTab(info: TerminalInfo, project: string, opts?: { session?: string }) {
    const local = inProject(project)
    const tab: TerminalTab = { ...info, name: info.title, named: false, project, openedAt: Date.now(), ...opts }
    const layout: TabLayout = { id: `tab-${tab.id}`, worktree: tab.worktree ?? '', root: { kind: 'pane', id: tab.id }, focus: tab.id }
    const selected = groupOf(local, layout.worktree)
    setFor(project, { tabs: [...state.tabs, tab], layouts: [...local.layouts, layout], selected,
      activeBy: { ...local.activeBy, [selected]: layout.id }, error: null, reveal: state.reveal + 1 })
    watchExit(tab.id)
  },

  setAgentState(id: string, value: 'working' | 'waiting' | '') {
    if (!state.tabs.some((t) => t.id === id)) return
    set({ agentStates: value ? { ...state.agentStates, [id]: value } : withoutStates([id]) })
  },

  async closeProject(project: string) {
    projectEpochs.set(project, (projectEpochs.get(project) ?? 0) + 1)
    const ids = state.tabs.filter((t) => t.project === project).map((t) => t.id)
    const views = { ...state.views }
    delete views[project]
    set({ tabs: state.tabs.filter((t) => t.project !== project), views,
      ...(project === state.project ? emptyView() : {}),
      waiting: state.waiting.filter((id) => !ids.includes(id)), agentStates: withoutStates(ids) }, false)
    await Promise.all(ids.map((id) => client.terminal.close(id).catch(() => {})))
  },

  /** `worktree` is the folder to open in; omitted, the clone itself. */
  async openTab(cli: string, cols = 80, rows = 24, task?: TaskInput, name?: string, worktree?: string) {
    const project = state.project
    const alive = terminal.lease(project)
    try {
      const info = await (worktree
        ? client.terminal.open(project, cli, cols, rows, task, worktree)
        : client.terminal.open(project, cli, cols, rows, task))
      if (!alive()) {
        await client.terminal.close(info.id).catch(() => {})
        return
      }
      terminal.addTab(info, project)
      const explicit = name?.trim()
      if (explicit) set({ tabs: state.tabs.map((t) => t.id === info.id
        ? { ...t, name: explicit, named: explicit !== task?.title } : t) })
    } catch (err) {
      if (alive()) set({ error: { message: messageOf(err), cli, task, name, worktree }, reveal: state.reveal + 1 })
    }
  },

  async split(dir: 'row' | 'column', target?: string, cols = 80, rows = 24) {
    const project = target ? projectOfSession(target) ?? state.project : state.project
    const layout = activeLayout(inProject(project))
    if (!layout) {
      if (!target) await terminal.openTab('', cols, rows, undefined, undefined, activeWorktree(state))
      return
    }
    const id = target ?? layout.focus
    if (!paneIds(layout.root).includes(id)) return
    try {
      const info = await (layout.worktree
        ? client.terminal.open(project, '', cols, rows, undefined, layout.worktree)
        : client.terminal.open(project, '', cols, rows, undefined))
      // The target may have exited while the bridge was starting the new shell.
      const local = inProject(project)
      const current = local.layouts.find((l) => l.id === layout.id)
      if (!current || !paneIds(current.root).includes(id)) {
        await client.terminal.close(info.id).catch(() => {})
        return
      }
      const tab: TerminalTab = { ...info, name: info.title, named: false, project, openedAt: Date.now() }
      setFor(project, { tabs: [...state.tabs, tab], layouts: local.layouts.map((l) => l.id === current.id
        ? { ...l, root: splitPane(l.root, id, dir, tab.id, `split-${tab.id}`), focus: tab.id } : l),
        error: null, reveal: state.reveal + 1 })
      watchExit(tab.id)
    } catch (err) {
      set({ error: { message: messageOf(err), cli: '', worktree: layout.worktree }, reveal: state.reveal + 1 })
    }
  },

  focusPane(sessionId: string) {
    const project = projectOfSession(sessionId)
    if (project === undefined) return
    const local = inProject(project)
    const layout = activeLayout(local)
    if (!layout || !paneIds(layout.root).includes(sessionId)) return
    setFor(project, { layouts: local.layouts.map((l) => l.id === layout.id ? { ...l, focus: sessionId } : l) })
  },

  setRatio(layoutId: string, splitId: string, ratio: number) {
    set({ layouts: state.layouts.map((l) => l.id === layoutId ? { ...l, root: setSplitRatio(l.root, splitId, ratio) } : l) })
  },

  async retry() {
    const err = state.error
    if (err) await terminal.openTab(err.cli, 80, 24, err.task, err.name, err.worktree)
  },

  setWorktrees(list: { path: string; main: boolean }[], project = state.project) {
    const local = inProject(project)
    const known = [...list.filter((w) => w.main), ...list.filter((w) => !w.main)].map((w) => w.path)
    const next = { ...local, known }
    const activeBy: Record<string, string> = {}
    for (const layout of local.layouts) {
      const group = groupOf(next, layout.worktree)
      if (!activeBy[group] || local.activeBy[group] === layout.id) activeBy[group] = layout.id
    }
    let selected = local.selected
    // A resumed session can arrive before this project's worktrees are first loaded.
    const previousLayout = activeLayout(local)
    if (local.known.length === 0 && known.length > 0 && previousLayout) selected = groupOf(next, previousLayout.worktree)
    if (known.length === 0) selected = ''
    else if (!known.includes(selected) && !(selected === OTHER_TERMINALS && activeBy[OTHER_TERMINALS])) selected = known[0]
    setFor(project, { known, selected, activeBy })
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
    const project = projectOfSession(id)
    if (project === undefined) return
    const local = inProject(project)
    const layout = local.layouts.find((l) => paneIds(l.root).includes(id))
    if (!layout) return
    const selected = groupOf(local, layout.worktree)
    setFor(project, { selected, layouts: local.layouts.map((l) => l.id === layout.id ? { ...l, focus: id } : l),
      activeBy: { ...local.activeBy, [selected]: layout.id }, reveal: state.reveal + 1, waiting: without(id) })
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

  reportError(message: string, cli: string) {
    set({ error: { message, cli }, reveal: state.reveal + 1 })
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
    const project = projectOfLayout(id)
    if (project === undefined) return
    const layout = inProject(project).layouts.find((l) => l.id === id)
    if (!layout) return
    const ids = paneIds(layout.root)
    removeLayout(id)
    await Promise.all(ids.map((sessionId) => client.terminal.close(sessionId).catch(() => {})))
  },

  /** Closes every project and Home, for sign-out and expired authentication. */
  async closeAll() {
    epoch++
    const ids = state.tabs.map((t) => t.id)
    set({ tabs: [], ...emptyView(), views: {}, agentStates: {}, error: null, waiting: [] }, false)
    await Promise.all(ids.map((id) => client.terminal.close(id).catch(() => {})))
  },
}

export const projectWaiting = (key: string) => (s: TerminalState): boolean =>
  s.tabs.some((t) => t.project === key && s.waiting.includes(t.id))
export const othersWaiting = (s: TerminalState): boolean =>
  s.tabs.some((t) => t.project !== s.project && s.waiting.includes(t.id))
export const agentState = (s: TerminalState, id: string): 'working' | 'waiting' | null => s.agentStates[id] ?? null
export const projectTabCount = (s: TerminalState, key: string): number => s.tabs.filter((t) => t.project === key).length

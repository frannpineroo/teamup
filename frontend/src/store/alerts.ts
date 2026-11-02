/**
 * Alerts that wait for the user: an agent waiting in a terminal, a task assigned to them
 * (store/assignments.ts). Unlike the teammates' activity
 * toasts (store/notifications.ts) they do not go away on their own. An alert also goes out as a
 * macOS notification when the window is not in front.
 */
import { useSyncExternalStore } from 'react'
import { client } from '../client'
import type { NotificationTarget } from '../client/types'
import { windowFocused } from '../lib/windowFocused'
import { lookingAt, subscribeTerminal, terminal } from './terminal'

export type Alert = { key: string; title: string; body: string; target: NotificationTarget }

const MAX_VISIBLE = 3

let state: Alert[] = []
let project: string | null = null
let openProject: ((id: string) => void) | null = null
/** A task to open as soon as its project is up. WorkspaceProvider takes it from here. */
let pendingOpen: { workspaceId: string; taskId: string } | null = null
const listeners = new Set<() => void>()

function set(next: Alert[]) {
  state = next
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function useAlerts(): Alert[] {
  return useSyncExternalStore(subscribe, () => state)
}

export function useAlertPendingOpen() {
  return useSyncExternalStore(subscribe, () => pendingOpen)
}

export function resetAlertsStore() {
  project = null
  openProject = null
  pendingOpen = null
  set([])
}

function onWaiting({ id, cli }: { id: string; cli: string }) {
  const s = terminal.getState()
  const tab = s.tabs.find((t) => t.id === id)
  if (!tab || lookingAt(s, id)) return
  terminal.markWaiting(id)
  alerts.raise({
    key: `term:${id}`,
    title: `${cli || 'Agent'} is waiting`,
    body: project ? `${project} · ${tab.name}` : tab.name,
    target: { kind: 'terminal', terminalId: id },
  })
}

/** An agent's alert lives as long as its tab's mark. */
function followTerminalMarks() {
  const { waiting } = terminal.getState()
  alerts.dismissWhere((a) => a.target.kind === 'terminal' && !waiting.includes(a.target.terminalId ?? ''))
}

export const alerts = {
  getState: () => state,

  /** The open project, which an agent's alert names. Terminals end when a project closes. */
  setProject(name: string | null) {
    project = name
  },

  /** How to open a project, which only the shell knows. */
  setOpenProject(open: (id: string) => void) {
    openProject = open
  },

  getPendingOpen: () => pendingOpen,

  clearPendingOpen() {
    pendingOpen = null
    for (const l of listeners) l()
  },

  raise(alert: Alert) {
    if (state.some((a) => a.key === alert.key)) return
    set([...state, alert].slice(-MAX_VISIBLE))
    if (!windowFocused()) void client.notifications.notify(alert.title, alert.body, alert.target).catch(() => {})
  },

  dismiss(key: string) {
    alerts.dismissWhere((a) => a.key === key)
  },

  dismissWhere(pred: (alert: Alert) => boolean) {
    if (state.some(pred)) set(state.filter((a) => !pred(a)))
  },

  /** Listens while there is a session; the returned function stops it. */
  start(): () => void {
    followTerminalMarks()
    const onFocus = () => terminal.windowFocused()
    const stops = [
      client.terminal.onWaiting(onWaiting),
      client.notifications.onOpen(openTarget),
      subscribeTerminal(followTerminalMarks),
    ]
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      stops.forEach((stop) => stop())
    }
  },
}

/** Takes the user to an alert's place. A tab that has closed since opens nothing. */
export function openTarget(target: NotificationTarget) {
  if (target.kind === 'terminal' && terminal.getState().tabs.some((t) => t.id === target.terminalId)) {
    terminal.select(target.terminalId!)
  }
  if (target.kind === 'task' && target.workspaceId && target.taskId) {
    pendingOpen = { workspaceId: target.workspaceId, taskId: target.taskId }
    for (const l of listeners) l()
    openProject?.(target.workspaceId)
  }
}

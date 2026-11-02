/**
 * Tasks someone else assigned to the user, in any of their projects, that they have not opened
 * yet. Go finds them (desktop/internal/assignwatch) and keeps them across restarts; this store
 * holds the marks and decides what alerts.
 */
import { useMemo, useSyncExternalStore } from 'react'
import { client } from '../client'
import type { Assignment } from '../client/types'
import type { AnyOp } from '../domain/ops'
import { windowFocused } from '../lib/windowFocused'
import { alerts } from './alerts'

/** What the open project shows: the task on screen, and how to read one of its tasks. */
export type Place = {
  workspaceId: string
  taskId: string | null
  task(id: string): { seq: number; title: string } | undefined
}

let unseen: Assignment[] = []
let place: Place | null = null
const listeners = new Set<() => void>()

function setUnseen(next: Assignment[]) {
  unseen = next
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => void listeners.delete(l)
}

const alertKey = (workspaceId: string, taskId: string) => `task:${workspaceId}:${taskId}`
const isTask = (workspaceId: string, taskId: string) => (a: Assignment) => a.workspaceId === workspaceId && a.taskId === taskId

export function unseenInWorkspace(workspaceId: string): Set<string> {
  return new Set(unseen.filter((a) => a.workspaceId === workspaceId).map((a) => a.taskId))
}

export function workspacesWithUnseen(): Set<string> {
  return new Set(unseen.map((a) => a.workspaceId))
}

function useUnseen() {
  return useSyncExternalStore(subscribe, () => unseen)
}

export function useUnseenInWorkspace(workspaceId: string): Set<string> {
  const list = useUnseen()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => unseenInWorkspace(workspaceId), [list, workspaceId])
}

export function useWorkspacesWithUnseen(): Set<string> {
  const list = useUnseen()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => workspacesWithUnseen(), [list])
}

/** Whether a live op is someone else assigning this user a task. */
export function assignsToMe(op: AnyOp, userId: string): boolean {
  if (op.actorId === userId) return false
  if (op.op === 'task.assign') return (op.payload as { actorId: string }).actorId === userId
  if (op.op === 'task.create') return ((op.payload as { assigneeIds?: string[] }).assigneeIds ?? []).includes(userId)
  return false
}

function onNew(a: Assignment) {
  if (windowFocused() && place?.workspaceId === a.workspaceId && place.taskId === a.taskId) {
    void client.assignments.see(a.workspaceId, a.taskId).catch(() => {})
    return
  }
  setUnseen([...unseen.filter((u) => !isTask(a.workspaceId, a.taskId)(u)), a])
  const known = place?.workspaceId === a.workspaceId ? place.task(a.taskId) : undefined
  const actor = a.actorName || 'Someone'
  const title = known?.title || a.taskTitle
  alerts.raise({
    key: alertKey(a.workspaceId, a.taskId),
    title: known ? `${actor} assigned you #${known.seq}` : `${actor} assigned you a task`,
    body: title ? `${title} · ${a.workspaceName}` : a.workspaceName,
    target: { kind: 'task', workspaceId: a.workspaceId, taskId: a.taskId },
  })
}

export const assignments = {
  /** The open project tells what it shows; null when none is open. */
  setPlace(next: Place | null) {
    place = next
  },

  /** The marks from the last session. Their alerts already went out, so none go out again. */
  async load() {
    const list = await client.assignments.unseen().catch(() => null)
    if (!list) return
    setUnseen(list)
    const keys = new Set(list.map((a) => alertKey(a.workspaceId, a.taskId)))
    alerts.dismissWhere((a) => a.target.kind === 'task' && !keys.has(a.key))
  },

  see(workspaceId: string, taskId: string) {
    if (!unseen.some(isTask(workspaceId, taskId))) return
    setUnseen(unseen.filter((a) => !isTask(workspaceId, taskId)(a)))
    alerts.dismiss(alertKey(workspaceId, taskId))
    void client.assignments.see(workspaceId, taskId).catch(() => {})
  },

  /** Listens while the shell is up; the returned function stops it. */
  start(): () => void {
    void assignments.load()
    const onFocus = () => {
      if (place?.taskId) assignments.see(place.workspaceId, place.taskId)
    }
    const stop = client.assignments.onNew(onNew)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      stop()
    }
  },
}

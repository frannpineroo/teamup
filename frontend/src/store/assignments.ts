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
/** Tasks seen while a load is on its way: its answer may predate them. */
let seenWhileLoading: Set<string> | null = null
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

  /** The marks from the last session. Their alerts already went out, so none go out again.
   * What happened since the read began wins over its answer. */
  async load() {
    const seen = new Set<string>()
    seenWhileLoading = seen
    const list = await client.assignments.unseen().catch(() => null)
    seenWhileLoading = null
    if (!list) return
    const stored = list.filter(
      (a) => !seen.has(alertKey(a.workspaceId, a.taskId)) && !unseen.some(isTask(a.workspaceId, a.taskId)),
    )
    setUnseen([...stored, ...unseen])
  },

  see(workspaceId: string, taskId: string) {
    seenWhileLoading?.add(alertKey(workspaceId, taskId))
    if (!seenWhileLoading && !unseen.some(isTask(workspaceId, taskId))) return
    setUnseen(unseen.filter((a) => !isTask(workspaceId, taskId)(a)))
    alerts.dismiss(alertKey(workspaceId, taskId))
    void client.assignments.see(workspaceId, taskId).catch(() => {})
  },

  /** Listens while there is a session; the returned function stops it and forgets the
   * account's marks and alerts. The first check waits until this side can hear its answer. */
  start(): () => void {
    const onFocus = () => {
      if (place?.taskId) assignments.see(place.workspaceId, place.taskId)
    }
    const stop = client.assignments.onNew(onNew)
    window.addEventListener('focus', onFocus)
    void assignments.load().then(() => client.assignments.check())
    return () => {
      window.removeEventListener('focus', onFocus)
      stop()
      setUnseen([])
      alerts.dismissWhere((a) => a.target.kind === 'task')
    }
  },
}

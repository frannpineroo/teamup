/**
 * The Database view's schema read: the last result, its stamp, and what the user picked.
 * Outside WorkspaceProvider so polling never re-renders the workspace; an unchanged poll
 * does not even notify.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { client } from '../client'
import type { DbSchema } from '../client/types'

export const SCHEMA_POLL_MS = 3000

export type SchemaData = { current: DbSchema; head: DbSchema | null; files: string[] }
export type SchemaState = {
  workspaceId: string | null
  status: 'idle' | 'loading' | 'ready' | 'error'
  data: SchemaData | null
  stamp: string
  selected: string | null
  centerSeq: number
  filter: string
}

const EMPTY: DbSchema = { tables: [], warnings: [] }
const initial = (): SchemaState => ({ workspaceId: null, status: 'idle', data: null, stamp: '', selected: null, centerSeq: 0, filter: '' })

let state: SchemaState = initial()
const listeners = new Set<() => void>()
let inFlight: string | null = null

function set(next: Partial<SchemaState>) {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useSchema<T>(select: (s: SchemaState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

export const schema = {
  getState: () => state,

  /** Reads the schema; a matching stamp comes back unchanged and changes nothing. */
  async load(workspaceId: string) {
    if (state.workspaceId !== workspaceId) set({ ...initial(), workspaceId })
    if (inFlight === workspaceId) return
    inFlight = workspaceId
    if (!state.data) set({ status: 'loading' })
    try {
      const read = await client.git.schema(state.stamp)
      if (state.workspaceId !== workspaceId) return
      if (read.unchanged) {
        if (state.status !== 'ready') set({ status: 'ready' })
        return
      }
      set({ status: 'ready', stamp: read.stamp, data: { current: read.current ?? EMPTY, head: read.head ?? null, files: read.files ?? [] } })
    } catch {
      if (state.workspaceId === workspaceId) set({ status: 'error' })
    } finally {
      if (inFlight === workspaceId) inFlight = null
    }
  },

  select(key: string | null, center = false) {
    set({ selected: key, centerSeq: center ? state.centerSeq + 1 : state.centerSeq })
  },

  setFilter(filter: string) {
    set({ filter })
  },
}

/** Reads on mount and whenever refreshKey changes (git reloads), and polls while active. */
export function useSchemaSync(workspaceId: string, active: boolean, refreshKey: unknown) {
  useEffect(() => {
    if (active) void schema.load(workspaceId)
  }, [workspaceId, active, refreshKey])
  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => void schema.load(workspaceId), SCHEMA_POLL_MS)
    return () => window.clearInterval(id)
  }, [workspaceId, active])
}

export function resetSchemaStore() {
  state = initial()
  inFlight = null
  for (const l of listeners) l()
}

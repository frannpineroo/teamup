import { useSyncExternalStore } from 'react'
import { client } from '../client'
import type { AgentSession } from '../client/types'
import { subscribeTerminal, terminal } from './terminal'

type State = { status: 'idle' | 'loading' | 'ready' | 'error'; list: AgentSession[]; error: string | null }
let state: State = { status: 'idle', list: [], error: null }
let generation = 0
const listeners = new Set<() => void>()
function set(next: Partial<State>) { state = { ...state, ...next }; listeners.forEach((l) => l()) }
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } }
export function useAgentSessions<T>(select: (s: State) => T): T { return useSyncExternalStore(subscribe, () => select(state)) }
export function resetAgentSessionsStore() { generation++; set({ status: 'idle', list: [], error: null }) }
let stop: (() => void) | null = null
export const agentSessions = {
  getState: () => state,
  async load(): Promise<void> {
    const gen = ++generation
    set({ status: 'loading', error: null })
    try { const list = await client.agentSessions.list(); if (generation === gen) set({ status: 'ready', list }) }
    catch (err) { if (generation === gen) set({ status: 'error', error: err instanceof Error ? err.message : 'Could not load sessions' }) }
  },
  start(): () => void {
    if (stop) return () => {}
    let before = terminal.getState().tabs
    const off = subscribeTerminal(() => {
      const next = terminal.getState().tabs
      const ended = before.some((t) => t.cli !== '' && !next.some((n) => n.id === t.id))
      before = next
      if (ended && state.status !== 'idle') void agentSessions.load()
    })
    stop = () => { off(); stop = null }
    return stop
  },
}

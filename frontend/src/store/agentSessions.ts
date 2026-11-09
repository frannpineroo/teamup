import { useSyncExternalStore } from 'react'
import { client } from '../client'
import type { AgentSession } from '../client/types'
import { matchSessions } from '../lib/sessionMatch'
import { alerts, revealSession } from './alerts'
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
  async open(s: AgentSession): Promise<'opened' | 'revealed' | 'confirm' | 'blocked'> {
    const list = [s, ...state.list.filter((row) => row.id !== s.id || row.agent !== s.agent)]
    const tabId = matchSessions(terminal.getState().tabs, list)[s.id]
    if (tabId) { revealSession(tabId); return 'revealed' }
    try {
      const clis = await client.terminal.clis()
      if (!clis.clis.some((c) => c.id === s.agent && c.installed) || (s.agent === 'claude' && !s.dirExists)) return 'blocked'
      const modified = await client.agentSessions.modified(s.agent, s.id)
      if (Date.now() - Date.parse(modified) < 60_000) return 'confirm'
      return await agentSessions.openConfirmed(s)
    } catch (err) {
      terminal.reportError(err instanceof Error ? err.message : 'Could not resume session', s.agent)
      return 'blocked'
    }
  },
  async openConfirmed(s: AgentSession): Promise<'opened' | 'blocked'> {
    try {
      const current = terminal.getState().project
      const project = await client.projects.forDir(s.dir) || current
      const info = await client.terminal.resume(project, s.agent, s.id, s.dir, 80, 24)
      terminal.addTab(info, project, { session: s.id })
      if (project !== terminal.getState().project) alerts.navigate(project)
      return 'opened'
    } catch (err) {
      terminal.reportError(err instanceof Error ? err.message : 'Could not resume session', s.agent)
      return 'blocked'
    }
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

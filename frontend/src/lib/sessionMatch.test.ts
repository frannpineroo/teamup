import { expect, it } from 'vitest'
import type { AgentSession } from '../client/types'
import type { TerminalTab } from '../store/terminal'
import { matchSessions } from './sessionMatch'
const at = Date.parse('2026-11-08T12:00:00Z')
const tab = (changes: Partial<TerminalTab> = {}): TerminalTab => ({ id: 'tab', cli: 'claude', title: 'Claude Code', active: true, name: 'Claude Code', named: false, project: 'P1', openedAt: at, worktree: '/repo', ...changes })
const session = (id = 'S1', changes: Partial<AgentSession> = {}): AgentSession => ({ id, agent: 'claude', dir: '/repo', dirExists: true, firstPrompt: 'Hello', lastReply: 'Hi', messages: 2, subagents: 0, model: '', startedAt: new Date(at + 1000).toISOString(), updatedAt: new Date(at + 2000).toISOString(), modifiedAt: new Date(at + 2000).toISOString(), ...changes })
it('a resumed tab is matched by construction, including a Codex fallback folder', () => {
  expect(matchSessions([tab({ session: 'S1', worktree: '/fallback' })], [session('S1', { startedAt: '2000-01-01T00:00:00Z' })])).toEqual({ S1: 'tab' })
})
it('an agent tab matches a session started in its folder after it opened', () => expect(matchSessions([tab()], [session()])).toEqual({ S1: 'tab' }))
it('a new session in the same tab replaces the old one', () => {
  const newer = session('S2', { startedAt: new Date(at + 3000).toISOString(), updatedAt: new Date(at + 4000).toISOString() })
  expect(matchSessions([tab({ session: 'S1' })], [session(), newer])).toEqual({ S2: 'tab' })
})
it('two tabs of the same agent in one folder match nothing', () => {
  expect(matchSessions([tab(), tab({ id: 'other' })], [session()])).toEqual({})
  expect(matchSessions([tab({ session: 'S1' }), tab({ id: 'other' })], [session()])).toEqual({ S1: 'tab' })
})
it('an earlier session does not match', () => expect(matchSessions([tab()], [session('S1', { startedAt: new Date(at - 3000).toISOString() })])).toEqual({}))
it('a shell tab never matches', () => expect(matchSessions([tab({ cli: '', session: 'S1' })], [session()])).toEqual({}))

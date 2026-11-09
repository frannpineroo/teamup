import { describe, expect, it } from 'vitest'
import type { AgentSession } from '../client/types'
import { groupByDir, inScope, resumeCommand, search } from './sessionScope'
const sample = (id: string, dir = '/repo', changes: Partial<AgentSession> = {}): AgentSession => ({ id, agent: 'claude', dir, dirExists: true, firstPrompt: 'First question', lastReply: 'Final answer', messages: 2, subagents: 0, model: 'model', startedAt: '2026-11-08T10:00:00Z', updatedAt: '2026-11-08T11:00:00Z', modifiedAt: '2026-11-08T11:00:00Z', ...changes })
describe('session scope', () => {
  const list = [sample('a'), sample('b', '/repo.worktrees/gone'), sample('c', '/loose'), sample('d', '/other')]
  const ctx = { worktree: '/repo', clone: '/repo', known: ['/repo', '/loose'] }
  it('worktree scope', () => expect(inScope(list, 'worktree', ctx).map(s => s.id)).toEqual(['a']))
  it('project scope includes clone and its worktrees, also deleted ones', () => expect(inScope(list, 'project', ctx).map(s => s.id)).toEqual(['a', 'b', 'c']))
  it('all groups by folder and sorts by latest activity', () => {
    const groups = groupByDir([sample('a'), sample('b', '/repo', { updatedAt: '2026-11-08T12:00:00Z' }), sample('c', '/other')])
    expect(groups[0].dir).toBe('/repo'); expect(groups[0].sessions.map(s => s.id)).toEqual(['b', 'a'])
  })
  it('search matches first and last message', () => { expect(search(list, 'QUESTION')).toHaveLength(4); expect(search(list, 'answer')).toHaveLength(4); expect(search(list, 'absent')).toEqual([]) })
  it('resumeCommand quotes the folder', () => {
    expect(resumeCommand(sample('abc-123', "/a'b"))).toBe("cd '/a'\\''b' && claude --resume abc-123")
    expect(resumeCommand(sample('abc', '/repo', { agent: 'codex' }))).toBe("cd '/repo' && codex resume abc")
  })
})

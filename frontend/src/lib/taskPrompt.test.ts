import { describe, expect, it } from 'vitest'
import { branchFor, TASK_INSTRUCTION, taskPrompt, type TaskPromptInput } from './taskPrompt'

describe('branchFor', () => {
  it('slugs the title', () => {
    expect(branchFor(12, 'Login con GitHub')).toBe('task-12-login-con-github')
    expect(branchFor(3, 'Añadir acción: «pagar» ya!')).toBe('task-3-anadir-accion-pagar-ya')
    expect(branchFor(4, '🚀 Ship   it 🚀')).toBe('task-4-ship-it')
  })
  it('falls back to the number', () => {
    expect(branchFor(5, '')).toBe('task-5')
    expect(branchFor(6, '!!! ???')).toBe('task-6')
  })
  it('caps the slug at 40 characters without a trailing dash', () => {
    const b = branchFor(7, 'a'.repeat(39) + ' bcd')
    const slug = b.slice('task-7-'.length)
    expect(slug.length).toBeLessThanOrEqual(40)
    expect(slug.endsWith('-')).toBe(false)
    expect(slug).toBe('a'.repeat(39))
  })
})

const base: TaskPromptInput = {
  seq: 12, title: 'Login con GitHub', description: 'Use OAuth.', branch: 'task-12-login-con-github',
  checklist: [{ text: 'Register app', done: true }, { text: 'Callback', done: false }],
  messages: [{ author: 'Ana', at: '2026-09-30T17:02:00Z', body: 'Use the org app' }],
}

describe('taskPrompt', () => {
  it('renders every section and ends with the instruction', () => {
    const p = taskPrompt(base)
    expect(p.startsWith('# Task #12: Login con GitHub\n')).toBe(true)
    expect(p).toContain('\nBranch: task-12-login-con-github\n')
    expect(p).toContain('## Description\nUse OAuth.\n')
    expect(p).toContain('## Checklist\n- [x] Register app\n- [ ] Callback\n')
    expect(p).toContain('## Recent conversation\n- Ana (')
    expect(p).toContain('): Use the org app')
    expect(p.trimEnd().endsWith(TASK_INSTRUCTION)).toBe(true)
  })

  it('omits what is empty and says (none) for no description', () => {
    const p = taskPrompt({ ...base, description: '  ', branch: null, checklist: [], messages: [] })
    expect(p).toContain('## Description\n(none)\n')
    expect(p).not.toContain('Branch:')
    expect(p).not.toContain('## Checklist')
    expect(p).not.toContain('## Recent conversation')
  })

  it('keeps the last 20 messages, oldest first, and says so', () => {
    const messages = Array.from({ length: 25 }, (_, i) => ({ author: 'A', at: '2026-09-30T10:00:00Z', body: `m${i}` }))
    const p = taskPrompt({ ...base, messages })
    expect(p).toContain('## Recent conversation (last 20 messages)')
    expect(p).not.toContain('): m4\n')
    expect(p.indexOf('): m5')).toBeLessThan(p.indexOf('): m24'))
  })

  it('cuts long bodies and indents multi-line ones', () => {
    const p = taskPrompt({ ...base, messages: [
      { author: 'A', at: '2026-09-30T10:00:00Z', body: 'x'.repeat(2100) },
      { author: 'B', at: '2026-09-30T10:00:00Z', body: 'one\ntwo' },
    ] })
    expect(p).toContain('x'.repeat(2000) + '…')
    expect(p).not.toContain('x'.repeat(2001))
    expect(p).toContain('): one\n  two')
  })

  it('formats the time in local time', () => {
    const at = new Date(2026, 8, 30, 9, 5).toISOString()
    expect(taskPrompt({ ...base, messages: [{ author: 'A', at, body: 'b' }] })).toContain('- A (2026-09-30 09:05): b')
  })

  it('adds the review before the conversation', () => {
    const out = taskPrompt({
      seq: 7, title: 'Login', description: '', branch: 'feat', checklist: [],
      messages: [
        { author: 'Ana', at: '2026-01-02T10:00:00Z', body: 'use a constant', location: 'src/a.ts:42' },
        { author: 'Bruno', at: '2026-01-02T11:00:00Z', body: 'ok' },
      ],
      review: {
        number: 3, branch: 'feat', base: 'main',
        verdicts: [
          { reviewer: 'Ana', decision: 'rejected', note: 'fix the check', stale: false },
          { reviewer: 'Carla', decision: 'accepted', stale: true },
        ],
        comments: [{ location: 'src/a.ts:42', author: 'Ana', body: 'use a constant' }],
      },
    })
    const review = out.indexOf('## Review (PR #3, feat → main)')
    expect(review).toBeGreaterThan(-1)
    expect(review).toBeLessThan(out.indexOf('## Recent conversation'))
    expect(out).toContain('- Ana: changes requested — fix the check')
    expect(out).toContain('- Carla: approved (previous version)')
    expect(out).toContain('- src/a.ts:42 — Ana: use a constant')
    expect(out).toMatch(/- Ana \([^)]+\): src\/a\.ts:42 — use a constant/)
    expect(out).toMatch(/- Bruno \([^)]+\): ok/)
  })

  it('has no review block without a review', () => {
    expect(taskPrompt({ seq: 1, title: 't', description: '', branch: null, checklist: [], messages: [] })).not.toContain('## Review')
  })
})

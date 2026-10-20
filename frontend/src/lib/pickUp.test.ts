import { describe, expect, it } from 'vitest'
import type { PullRequest, Task } from '../types'
import { pickUpTasks } from './pickUp'

function t(id: string, o: Partial<Task> = {}): Task {
  return {
    id,
    seq: Number(id.slice(1)),
    title: id,
    description: '',
    status: 'backlog',
    progress: 0,
    participantIds: [],
    files: [],
    checklist: [],
    conversation: [],
    activity: [],
    changes: [],
    tests: [],
    priority: 'none',
    labelIds: [],
    updatedAt: '2026-01-01T00:00:00Z',
    ...o,
  }
}

const pr: PullRequest = { id: 'pr', number: 1, title: 'Review', state: 'open', authorId: 'me', branch: 'feat', base: 'main', headSha: 'abc', updatedAt: '', comments: 0, verdicts: [{ actorId: 'other', decision: 'rejected', commitSha: 'abc', at: '', stale: false }] }
const own = (id: string, patch: Partial<Task> = {}) => t(id, { participantIds: ['me'], ...patch })

describe('pickUpTasks', () => {
  it('excludes completed tasks and tasks without me', () => {
    expect(pickUpTasks([t('t1'), own('t2', { status: 'completed' }), own('t3')], new Map(), 'me').map(t => t.id)).toEqual(['t3'])
  })
  it('ranks changes requested, status and latest update', () => {
    const tasks = [own('t1'), own('t2', { status: 'review' }), own('t3', { status: 'in_progress' }), own('t4', { pr: { id: 'pr', number: 1, state: 'open' } }), own('t5', { status: 'in_progress', updatedAt: '2026-10-20' })]
    expect(pickUpTasks(tasks, new Map([['pr', pr]]), 'me').map(t => t.id)).toEqual(['t4', 't5', 't3', 't2', 't1'])
    const stale = { ...pr, verdicts: pr.verdicts.map(v => ({ ...v, stale: true })) }
    expect(pickUpTasks(tasks, new Map([['pr', stale]]), 'me')[0].id).toBe('t5')
  })
  it('caps results at five by default', () => {
    expect(pickUpTasks(Array.from({ length: 8 }, (_, i) => own(`t${i}`)), new Map(), 'me')).toHaveLength(5)
  })
})

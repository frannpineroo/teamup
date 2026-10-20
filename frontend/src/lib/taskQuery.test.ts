import { beforeEach, describe, expect, it } from 'vitest'
import type { Task } from '../types'
import { DEFAULT_QUERY, applySavedFilter, savedFilterOf, groupByStatus, isFiltered, loadTaskQuery, queryTasks, saveTaskQuery, type TaskQuery } from './taskQuery'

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
const ctx = { me: 'user-1', labelIds: new Set(['l1', 'l2']), memberIds: new Set(['user-1', 'user-2']) }
const ids = (tasks: Task[]) => tasks.map((x) => x.id)

describe('queryTasks', () => {
  const tasks = [
    t('t1', { title: 'Login', status: 'in_progress', labelIds: ['l1'], participantIds: ['user-1'], priority: 'low', dueDate: '2026-07-10', updatedAt: '2026-01-03T00:00:00Z' }),
    t('t2', { title: 'Docs', description: 'write the login guide', labelIds: ['l2'], priority: 'urgent', updatedAt: '2026-01-01T00:00:00Z' }),
    t('t3', { title: 'Deploy', participantIds: ['user-2'], priority: 'high', dueDate: '2026-07-02', updatedAt: '2026-01-02T00:00:00Z' }),
  ]
  const q = (o: Partial<TaskQuery>) => ({ ...DEFAULT_QUERY, ...o })

  it('sorts by updated, priority, due date and number', () => {
    expect(ids(queryTasks(tasks, q({}), ctx))).toEqual(['t1', 't3', 't2'])
    expect(ids(queryTasks(tasks, q({ sort: 'priority' }), ctx))).toEqual(['t2', 't3', 't1'])
    expect(ids(queryTasks(tasks, q({ sort: 'due' }), ctx))).toEqual(['t3', 't1', 't2'])
    expect(ids(queryTasks(tasks, q({ sort: 'number' }), ctx))).toEqual(['t3', 't2', 't1'])
  })

  it('searches title, #seq and description', () => {
    expect(ids(queryTasks(tasks, q({ search: 'login' }), ctx))).toEqual(['t1', 't2'])
    expect(ids(queryTasks(tasks, q({ search: '#3' }), ctx))).toEqual(['t3'])
  })

  it('filters by status, labels and assignee', () => {
    expect(ids(queryTasks(tasks, q({ status: 'in_progress' }), ctx))).toEqual(['t1'])
    expect(ids(queryTasks(tasks, q({ labelIds: ['l1', 'l2'] }), ctx))).toEqual(['t1', 't2'])
    expect(ids(queryTasks(tasks, q({ assignee: 'me' }), ctx))).toEqual(['t1'])
    expect(ids(queryTasks(tasks, q({ assignee: 'unassigned' }), ctx))).toEqual(['t2'])
    expect(ids(queryTasks(tasks, q({ assignee: 'user-2' }), ctx))).toEqual(['t3'])
  })

  it('ignores an assignee who is not in this project', () => {
    expect(ids(queryTasks(tasks, q({ assignee: 'someone-elsewhere' }), ctx))).toEqual(['t1', 't3', 't2'])
  })

  it('ignores labels that no longer exist', () => {
    expect(ids(queryTasks(tasks, q({ labelIds: ['gone'] }), ctx))).toEqual(['t1', 't3', 't2'])
  })

  it('knows when it is filtered', () => {
    expect(isFiltered(DEFAULT_QUERY)).toBe(false)
    expect(isFiltered(q({ sort: 'priority', layout: 'board' }))).toBe(false)
    expect(isFiltered(q({ search: 'x' }))).toBe(true)
  })
})

describe('task query preference', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips everything but the search', () => {
    saveTaskQuery({ ...DEFAULT_QUERY, layout: 'board', sort: 'due', search: 'x', labelIds: ['l1'] })
    expect(loadTaskQuery()).toEqual({ ...DEFAULT_QUERY, layout: 'board', sort: 'due', labelIds: ['l1'] })
  })

  it('falls back to the default on garbage', () => {
    localStorage.setItem('teamup.taskQuery', '{"layout":"grid","sort":42')
    expect(loadTaskQuery()).toEqual(DEFAULT_QUERY)
  })
})

describe('saved filters and grouping', () => {
  it('applies only assignee and due for each saved filter', () => {
    const q = { ...DEFAULT_QUERY, search: 'keep', labelIds: ['l1'] }
    for (const filter of ['all', 'mine', 'week'] as const) {
      const next = applySavedFilter(q, filter)
      expect(savedFilterOf(next)).toBe(filter)
      expect(next.search).toBe('keep')
      expect(next.labelIds).toEqual(['l1'])
    }
    expect(savedFilterOf({ ...q, assignee: 'me', due: 'week' })).toBeNull()
  })
  it('groups in review, progress, backlog, completed order, omitting empty groups', () => {
    expect(groupByStatus([t('t1'), t('t2', { status: 'review' }), t('t3', { status: 'completed' })]).map(g => g.status)).toEqual(['review', 'backlog', 'completed'])
  })
  it('loads and saves due and group, falling back for invalid saved values', () => {
    localStorage.setItem('teamup.taskQuery', JSON.stringify({ due: 'invalid', group: 'invalid' }))
    expect(loadTaskQuery()).toMatchObject({ due: 'any', group: 'status' })
    saveTaskQuery({ ...DEFAULT_QUERY, due: 'week', group: 'none' })
    expect(loadTaskQuery()).toMatchObject({ due: 'week', group: 'none' })
  })
  it('filters this week and counts due as an active filter', () => {
    const date = new Date()
    const local = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const q = { ...DEFAULT_QUERY, due: 'week' as const }
    expect(queryTasks([t('t1', { dueDate: local }), t('t2')], q, ctx).map(t => t.id)).toEqual(['t1'])
    expect(isFiltered(q)).toBe(true)
  })
})

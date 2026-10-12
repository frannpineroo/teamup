import { describe, expect, it } from 'vitest'
import { addDays } from './due'
import { overviewSections } from './overview'
import type { Task } from '../types'

const t = (id: string, o: Partial<Task> = {}): Task =>
  ({
    id,
    seq: Number(id),
    title: id,
    description: '',
    status: 'backlog',
    progress: 0,
    participantIds: [],
    priority: 'none',
    labelIds: [],
    updatedAt: '2026-01-01T00:00:00Z',
    files: [],
    checklist: [],
    conversation: [],
    activity: [],
    changes: [],
    tests: [],
    ...o,
  }) as Task

const today = '2026-10-12'

describe('addDays', () => {
  it('crosses months and years', () => {
    expect(addDays('2026-10-30', 6)).toBe('2026-11-05')
    expect(addDays('2026-12-28', 6)).toBe('2027-01-03')
  })
})

describe('overviewSections', () => {
  it('My tasks: mine and open, by priority then number', () => {
    const tasks = [
      t('3', { participantIds: ['me'], priority: 'low' }),
      t('1', { participantIds: ['me'], priority: 'urgent' }),
      t('2', { participantIds: ['me'], priority: 'low' }),
      t('4', { participantIds: ['me'], status: 'completed', priority: 'urgent' }),
      t('5', { participantIds: ['other'], priority: 'urgent' }),
    ]
    expect(overviewSections(tasks, 'me', today).mine.map((x) => x.id)).toEqual(['1', '2', '3'])
  })

  it('Due soon: overdue and the next 7 days counting today, open only, by date', () => {
    const tasks = [
      t('1', { dueDate: '2026-10-18' }), // today + 6: in
      t('2', { dueDate: '2026-10-19' }), // today + 7: out
      t('3', { dueDate: '2026-10-12' }), // today: in
      t('4', { dueDate: '2026-10-01' }), // overdue: in
      t('5', { dueDate: '2026-10-01', status: 'completed' }), // done: out
      t('6'), // no date: out
    ]
    expect(overviewSections(tasks, 'me', today).dueSoon.map((x) => x.id)).toEqual(['4', '3', '1'])
  })

  it('In motion: in progress and review, newest update first; a task may be in every section', () => {
    const tasks = [
      t('1', { status: 'in_progress', updatedAt: '2026-10-01T00:00:00Z', participantIds: ['me'], dueDate: today }),
      t('2', { status: 'review', updatedAt: '2026-10-05T00:00:00Z' }),
      t('3', { status: 'backlog' }),
    ]
    const s = overviewSections(tasks, 'me', today)
    expect(s.inMotion.map((x) => x.id)).toEqual(['2', '1'])
    expect(s.mine.map((x) => x.id)).toEqual(['1'])
    expect(s.dueSoon.map((x) => x.id)).toEqual(['1'])
  })
})

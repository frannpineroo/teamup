import { describe, expect, it } from 'vitest'
import { dueThisWeek, isOverdue, shortDate, todayLocal } from './due'

describe('due dates', () => {
  it('formats today in local time', () => {
    expect(todayLocal(new Date(2026, 6, 2, 23, 30))).toBe('2026-07-02')
  })
  it('shortens a date', () => {
    expect(shortDate('2026-07-02')).toBe('Jul 2')
    expect(shortDate('2026-12-31')).toBe('Dec 31')
  })
  it('is overdue before today unless completed', () => {
    expect(isOverdue({ dueDate: '2026-07-01', status: 'review' }, '2026-07-02')).toBe(true)
    expect(isOverdue({ dueDate: '2026-07-02', status: 'review' }, '2026-07-02')).toBe(false)
    expect(isOverdue({ dueDate: '2026-07-01', status: 'completed' }, '2026-07-02')).toBe(false)
    expect(isOverdue({ status: 'backlog' }, '2026-07-02')).toBe(false)
  })
})

it('includes today through Sunday using local date-only values', () => {
  const sunday = new Date(2026, 9, 25, 12)
  expect(dueThisWeek({ dueDate: '2026-10-25', status: 'backlog' }, sunday)).toBe(true)
  expect(dueThisWeek({ dueDate: '2026-10-24', status: 'backlog' }, sunday)).toBe(false)
  expect(dueThisWeek({ dueDate: '2026-10-26', status: 'backlog' }, sunday)).toBe(false)
  expect(dueThisWeek({ dueDate: '2026-10-25', status: 'review' }, new Date(2026, 9, 21))).toBe(true)
  expect(dueThisWeek({ dueDate: '2026-10-25', status: 'completed' }, sunday)).toBe(false)
  expect(dueThisWeek({ status: 'backlog' }, sunday)).toBe(false)
})

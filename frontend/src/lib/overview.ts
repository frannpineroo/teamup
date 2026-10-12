import type { Task } from '../types'
import { addDays, todayLocal } from './due'
import { priorityRank } from './priority'

/** Days ahead that count as due soon, today included. */
const DUE_WINDOW = 7

/** Overview's three lenses on the tasks. A task can be in more than one. */
export function overviewSections(tasks: Task[], me: string, today = todayLocal()) {
  const open = tasks.filter((t) => t.status !== 'completed')
  const last = addDays(today, DUE_WINDOW - 1)
  const mine = open
    .filter((t) => t.participantIds.includes(me))
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.seq - b.seq)
  const dueSoon = open
    .filter((t) => t.dueDate && t.dueDate <= last)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || a.seq - b.seq)
  const inMotion = tasks
    .filter((t) => t.status === 'in_progress' || t.status === 'review')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return { mine, dueSoon, inMotion }
}

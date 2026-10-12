import type { TaskPriority } from '../types'

/** Most urgent first; the order of every priority menu and of Sort by priority. */
export const PRIORITIES: { id: TaskPriority; label: string }[] = [
  { id: 'urgent', label: 'Urgent' },
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low' },
  { id: 'none', label: 'No priority' },
]

export function priorityRank(p: TaskPriority): number {
  return PRIORITIES.findIndex((x) => x.id === p)
}

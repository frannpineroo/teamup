import type { TaskStatus } from '../types'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Today's date on this device, as YYYY-MM-DD. */
export function todayLocal(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** A due date before today on a task that is not completed. */
export function isOverdue(task: { dueDate?: string; status: TaskStatus }, today = todayLocal()): boolean {
  return Boolean(task.dueDate) && task.status !== 'completed' && task.dueDate! < today
}

export function shortDate(date: string): string {
  const [, m, d] = date.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}`
}

/** date plus days, as YYYY-MM-DD; works in local time like todayLocal. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return todayLocal(new Date(y, m - 1, d + days))
}

/** Due today through this week's Sunday in local time, excluding completed tasks. */
export function dueThisWeek(task: { dueDate?: string; status: TaskStatus }, now = new Date()): boolean {
  if (!task.dueDate || task.status === 'completed') return false
  const today = todayLocal(now)
  const sunday = addDays(today, (7 - now.getDay()) % 7)
  return task.dueDate >= today && task.dueDate <= sunday
}

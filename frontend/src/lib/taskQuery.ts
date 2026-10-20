import type { Task, TaskStatus } from '../types'
import { dueThisWeek } from './due'
import { priorityRank } from './priority'

export type TaskSort = 'updated' | 'priority' | 'due' | 'number'
export type TaskDue = 'any' | 'week'
export type TaskGroup = 'status' | 'none'
export type SavedFilter = 'all' | 'mine' | 'week'
export type TaskLayout = 'list' | 'board'
/** 'anyone', 'me', 'unassigned' or an actor id. */
export type AssigneeFilter = string
export type TaskQuery = {
  due: TaskDue
  group: TaskGroup
  layout: TaskLayout
  search: string
  status: TaskStatus | 'all'
  labelIds: string[]
  assignee: AssigneeFilter
  sort: TaskSort
}

export const DEFAULT_QUERY: TaskQuery = { due: 'any', group: 'status', layout: 'list', search: '', status: 'all', labelIds: [], assignee: 'anyone', sort: 'updated' }

const KEY = 'teamup.taskQuery'
const STATUSES = ['all', 'backlog', 'in_progress', 'review', 'completed']
const SORTS = ['updated', 'priority', 'due', 'number']

/** The saved layout, filters and sort for this device; the search is never saved. */
export function loadTaskQuery(): TaskQuery {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<TaskQuery>
    return {
      layout: raw.layout === 'board' ? 'board' : 'list',
      due: raw.due === 'week' ? 'week' : 'any',
      group: raw.group === 'none' ? 'none' : 'status',
      search: '',
      status: STATUSES.includes(raw.status as string) ? (raw.status as TaskQuery['status']) : 'all',
      labelIds: Array.isArray(raw.labelIds) ? raw.labelIds.filter((x): x is string => typeof x === 'string') : [],
      assignee: typeof raw.assignee === 'string' && raw.assignee ? raw.assignee : 'anyone',
      sort: SORTS.includes(raw.sort as string) ? (raw.sort as TaskSort) : 'updated',
    }
  } catch {
    return DEFAULT_QUERY
  }
}

export function saveTaskQuery(q: TaskQuery): void {
  try {
    const { search: _search, ...rest } = q
    localStorage.setItem(KEY, JSON.stringify(rest))
  } catch {
    // Not persisted; the choice still holds for this session.
  }
}

export function isFiltered(q: TaskQuery): boolean {
  return q.search.trim() !== '' || q.status !== 'all' || q.labelIds.length > 0 || q.assignee !== 'anyone' || q.due !== 'any'
}

/** Resets the filters and the search, keeping the layout and the sort. */
export function clearedQuery(q: TaskQuery): TaskQuery {
  return { ...DEFAULT_QUERY, layout: q.layout, sort: q.sort, group: q.group }
}

const byUpdated = (a: Task, b: Task) => b.updatedAt.localeCompare(a.updatedAt)

const SORTERS: Record<TaskSort, (a: Task, b: Task) => number> = {
  updated: byUpdated,
  priority: (a, b) => priorityRank(a.priority) - priorityRank(b.priority) || byUpdated(a, b),
  due: (a, b) => {
    if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate) || byUpdated(a, b)
    if (a.dueDate || b.dueDate) return a.dueDate ? -1 : 1
    return byUpdated(a, b)
  },
  number: (a, b) => b.seq - a.seq,
}

const KEYWORDS = ['anyone', 'me', 'unassigned']

/** The tasks that pass the query, in its order. Labels that no longer exist, and an assignee
 * who is not in this project (the query is saved per device, not per project), are ignored. */
export function queryTasks(
  tasks: Task[],
  q: TaskQuery,
  ctx: { me: string; labelIds: ReadonlySet<string>; memberIds: ReadonlySet<string> },
): Task[] {
  const search = q.search.trim().toLowerCase()
  const labels = q.labelIds.filter((id) => ctx.labelIds.has(id))
  const assignee = KEYWORDS.includes(q.assignee) || ctx.memberIds.has(q.assignee) ? q.assignee : 'anyone'
  return tasks
    .filter((t) => {
      if (q.due === 'week' && !dueThisWeek(t)) return false
      if (search && !`#${t.seq} ${t.title} ${t.description}`.toLowerCase().includes(search)) return false
      if (q.status !== 'all' && t.status !== q.status) return false
      if (labels.length && !t.labelIds.some((id) => labels.includes(id))) return false
      if (assignee === 'me' && !t.participantIds.includes(ctx.me)) return false
      if (assignee === 'unassigned' && t.participantIds.length > 0) return false
      if (!KEYWORDS.includes(assignee) && !t.participantIds.includes(assignee)) return false
      return true
    })
    .sort(SORTERS[q.sort])
}


export function savedFilterOf(q: TaskQuery): SavedFilter | null {
  if (q.assignee === 'anyone' && q.due === 'any') return 'all'
  if (q.assignee === 'me' && q.due === 'any') return 'mine'
  if (q.assignee === 'anyone' && q.due === 'week') return 'week'
  return null
}

export function applySavedFilter(q: TaskQuery, filter: SavedFilter): TaskQuery {
  return { ...q, assignee: filter === 'mine' ? 'me' : 'anyone', due: filter === 'week' ? 'week' : 'any' }
}

export function groupByStatus(tasks: Task[]): { status: TaskStatus; tasks: Task[] }[] {
  return (['review', 'in_progress', 'backlog', 'completed'] as const)
    .map((status) => ({ status, tasks: tasks.filter((task) => task.status === status) }))
    .filter((group) => group.tasks.length > 0)
}

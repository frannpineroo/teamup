import type { PullRequest, Task } from '../types'

/** Open tasks involving me, with current requests for changes first. */
export function pickUpTasks(tasks: Task[], prsById: ReadonlyMap<string, PullRequest>, me: string, limit = 5): Task[] {
  const rank = (task: Task) => {
    const pr = task.pr ? prsById.get(task.pr.id) : undefined
    if (pr && (pr.state === 'open' || pr.state === 'draft') && pr.verdicts.some((v) => v.decision === 'rejected' && !v.stale)) return 0
    return task.status === 'in_progress' ? 1 : task.status === 'review' ? 2 : 3
  }
  return tasks.filter((task) => task.status !== 'completed' && task.participantIds.includes(me))
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit)
}

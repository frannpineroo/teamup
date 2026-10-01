import type { Id } from '../domain/types'

/** The task the user is working on: the newest live task tab (see `liveTaskTabs`) whose task
 * still exists. Its activity is the tab title with " · " read as " with ". */
export function workingTarget(key: string, tasks: Record<Id, unknown>): { taskId: string; activity: string } | null {
  const lines = key ? key.split('\n') : []
  for (let i = lines.length - 1; i >= 0; i--) {
    const [taskId, title] = lines[i].split('\t')
    if (tasks[taskId]) return { taskId, activity: `Working on ${title.replace(' · ', ' with ')}` }
  }
  return null
}

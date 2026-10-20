const key = (workspaceId: string) => `teamup.recentTasks.${workspaceId}`

export function loadRecentTasks(workspaceId: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(workspaceId)) ?? '[]')
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string'))].slice(0, 5) : []
  } catch {
    return []
  }
}

export function noteRecentTask(workspaceId: string, taskId: string): string[] {
  try {
    const ids = [taskId, ...loadRecentTasks(workspaceId).filter((id) => id !== taskId)].slice(0, 5)
    localStorage.setItem(key(workspaceId), JSON.stringify(ids))
    return ids
  } catch {
    return []
  }
}

import { clearedQuery, isFiltered, queryTasks } from '../lib/taskQuery'
import { TaskFilters } from '../shared/components/TaskFilters'
import { TaskRow } from '../shared/components/TaskRow'
import { useDomain, useUi } from '../store/workspace'
import { TaskDetail } from './TaskDetail'

export function Tasks() {
  const { workspace, index, currentUserId, openTask } = useDomain()
  const { taskId, taskQuery, dispatch } = useUi()

  if (taskId) {
    const task = index.tasksById.get(taskId)
    if (task) return <TaskDetail task={task} />
  }

  const rows = queryTasks(workspace.tasks, taskQuery, { me: currentUserId, labelIds: new Set(index.labelsById.keys()) })

  return (
    <div className="page">
      <div className="page-head">
        <h1>Tasks</h1>
      </div>
      <TaskFilters />
      {workspace.tasks.length === 0 && (
        <div className="empty">
          No tasks yet.{' '}
          <button className="btn" type="button" onClick={() => dispatch({ type: 'set-prompt', prompt: 'create-task' })}>
            New task
          </button>
        </div>
      )}
      {workspace.tasks.length > 0 && rows.length === 0 && isFiltered(taskQuery) && (
        <div className="empty">
          No tasks match these filters.{' '}
          <button className="btn" type="button" onClick={() => dispatch({ type: 'set-task-query', patch: clearedQuery(taskQuery) })}>
            Clear filters
          </button>
        </div>
      )}
      {rows.map((task) => (
        <TaskRow key={task.id} task={task} onOpen={openTask} />
      ))}
    </div>
  )
}

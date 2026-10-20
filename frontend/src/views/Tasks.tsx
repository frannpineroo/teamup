import { clearedQuery, isFiltered, queryTasks } from '../lib/taskQuery'
import { TaskBoard } from '../shared/components/TaskBoard'
import { TaskFilters } from '../shared/components/TaskFilters'
import { TaskGroups } from '../shared/components/TaskGroups'
import { useDomain, useUi } from '../store/workspace'
import { TaskDetail } from './TaskDetail'
import { Button } from '../shared/components/Button'

export function Tasks() {
  const { workspace, index, currentUserId } = useDomain()
  const { taskId, taskQuery, dispatch } = useUi()

  if (taskId) {
    const task = index.tasksById.get(taskId)
    if (task) return <TaskDetail task={task} />
  }

  const rows = queryTasks(workspace.tasks, taskQuery, { me: currentUserId, labelIds: new Set(index.labelsById.keys()), memberIds: new Set(index.membersById.keys()) })

  return (
    <div className="page">
      <div className="page-head">
        <h1>Tasks</h1>
        <div className="tabs segmented" role="tablist" aria-label="Task layout">
          {(['list', 'board'] as const).map((layout) => (
            <button
              key={layout}
              type="button"
              role="tab"
              aria-selected={taskQuery.layout === layout}
              className={taskQuery.layout === layout ? 'on' : ''}
              onClick={() => dispatch({ type: 'set-task-query', patch: { layout } })}
            >
              {layout === 'list' ? 'List' : 'Board'}
            </button>
          ))}
        </div>
        <Button variant="primary" onClick={() => dispatch({ type: 'set-prompt', prompt: 'create-task' })}>New task</Button>
      </div>
      <TaskFilters />
      {workspace.tasks.length === 0 && (
        <div className="empty">
          No tasks yet.{' '}
          <Button type="button" onClick={() => dispatch({ type: 'set-prompt', prompt: 'create-task' })}>
            New task
          </Button>
        </div>
      )}
      {workspace.tasks.length > 0 && rows.length === 0 && isFiltered(taskQuery) && (
        <div className="empty">
          No tasks match these filters.{' '}
          <Button type="button" onClick={() => dispatch({ type: 'set-task-query', patch: clearedQuery(taskQuery) })}>
            Clear filters
          </Button>
        </div>
      )}
      {taskQuery.layout === 'board' && workspace.tasks.length > 0 && <TaskBoard tasks={rows} status={taskQuery.status} />}
      {taskQuery.layout === 'list' && <TaskGroups tasks={rows} />}
    </div>
  )
}

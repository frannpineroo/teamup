import { memo } from 'react'
import { useDomain, useUi } from '../store/workspace'
import { Bar, StatusBadge } from '../components/ui'
import { TaskDetail } from './TaskDetail'
import type { Task, TaskStatus } from '../types'

const FILTERS: { id: TaskStatus | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'backlog', label: 'Backlog' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'review', label: 'Review' },
  { id: 'completed', label: 'Completed' },
]

const TaskRow = memo(function TaskRow({
  task,
  assigneeLabel,
  onOpen,
}: {
  task: Task
  assigneeLabel: string
  onOpen: (id: string) => void
}) {
  return (
    <button className="task-row" type="button" onClick={() => onOpen(task.id)}>
      <div>
        <div className="t-title">{task.title}</div>
        <div className="t-meta">
          <StatusBadge status={task.status} />
          <span>{assigneeLabel}</span>
          {task.pr ? <span>PR #{task.pr.number}</span> : task.branch ? <span>{task.branch}</span> : null}
        </div>
      </div>
      <Bar value={task.progress} />
      <span className="mute">{task.progress}%</span>
    </button>
  )
})

export function Tasks() {
  const { workspace, index, dispatch, openTask } = useDomain()
  const { taskId, taskFilter } = useUi()

  if (taskId) {
    const task = index.tasksById.get(taskId)
    if (task) return <TaskDetail task={task} />
  }

  const rows = workspace.tasks.filter((t) => taskFilter === 'all' || t.status === taskFilter)

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Tasks</h1>
          <p>Everything in motion in this project.</p>
        </div>
        <button className="btn primary" type="button" onClick={() => dispatch({ type: 'set-prompt', prompt: 'create-task' })}>
          New task
        </button>
      </div>

      <div className="tabs" role="tablist" aria-label="Filter tasks">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            className={taskFilter === f.id ? 'on' : ''}
            role="tab"
            aria-selected={taskFilter === f.id}
            type="button"
            onClick={() => dispatch({ type: 'set-filter', filter: f.id })}
          >
            {f.label}
          </button>
        ))}
      </div>

      {workspace.tasks.length === 0 && <div className="empty">No tasks yet.</div>}
      {workspace.tasks.length > 0 && rows.length === 0 && <div className="empty">No tasks in this state.</div>}

      {rows.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          assigneeLabel={
            task.participantIds
              .map((id) => index.membersById.get(id)?.name)
              .filter(Boolean)
              .join(' · ') || 'Unassigned'
          }
          onOpen={openTask}
        />
      ))}
    </div>
  )
}

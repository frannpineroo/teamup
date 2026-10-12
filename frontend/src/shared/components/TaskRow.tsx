import { memo } from 'react'
import type { Task } from '../../types'
import { Bar, StatusBadge } from './ui'

export const TaskRow = memo(function TaskRow({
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

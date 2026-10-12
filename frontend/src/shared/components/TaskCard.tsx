import { memo, useState } from 'react'
import { isOverdue, shortDate } from '../../lib/due'
import { PRIORITIES } from '../../lib/priority'
import { useDomain } from '../../store/workspace'
import type { Task, TaskStatus } from '../../types'
import { LabelChip } from './LabelChip'
import { PriorityDot } from './PriorityPill'
import { Avatar } from './ui'
import { Button } from './Button'

const MOVE: { id: TaskStatus; label: string }[] = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'review', label: 'Review' },
  { id: 'completed', label: 'Completed' },
]

/** A task on the board. Drag it to another column, or use ••• → Move to. */
export const TaskCard = memo(function TaskCard({
  task,
  onDragStart,
  onDragEnd,
}: {
  task: Task
  onDragStart: (id: string) => void
  onDragEnd: () => void
}) {
  const { index, dispatch, openTask } = useDomain()
  const [menu, setMenu] = useState(false)
  const labels = task.labelIds.map((id) => index.labelsById.get(id)).filter((l) => l !== undefined)
  const people = task.participantIds.map((id) => index.membersById.get(id)).filter((m) => m !== undefined)
  const done = task.checklist.filter((c) => c.done).length
  const priority = PRIORITIES.find((p) => p.id === task.priority)!
  return (
    <article className="task-card">
      <div className="task-card-top">
        {task.priority !== 'none' && (
          <span className="pill">
            <PriorityDot priority={task.priority} />
            {priority.label}
          </span>
        )}
        <span style={{ position: 'relative', marginLeft: 'auto' }}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={`Actions for #${task.seq}`}
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
            icon="•••"
          />
          {menu && (
            <div className="menu-pop" role="menu">
              {MOVE.filter((s) => s.id !== task.status).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(false)
                    dispatch({ type: 'set-status', taskId: task.id, status: s.id })
                  }}
                >
                  Move to {s.label}
                </button>
              ))}
            </div>
          )}
        </span>
      </div>
      <button
        type="button"
        className="task-card-main"
        draggable
        aria-label={`#${task.seq} ${task.title}`}
        onDragStart={(e) => {
          e.dataTransfer?.setData('text/plain', task.id)
          onDragStart(task.id)
        }}
        onDragEnd={onDragEnd}
        onClick={() => openTask(task.id)}
      >
        {labels.length > 0 && (
          <span className="label-list">
            {labels.map((l) => (
              <LabelChip key={l.id} label={l} />
            ))}
          </span>
        )}
        <b>{task.title}</b>
        {task.description && <span className="task-card-desc">{task.description}</span>}
        <span className="task-card-foot">
          <span className="people">
            {people.map((m) => (
              <Avatar key={m.id} member={m} />
            ))}
          </span>
          {task.dueDate && <span className={`due${isOverdue(task) ? ' overdue' : ''}`}>{shortDate(task.dueDate)}</span>}
          {task.checklist.length > 0 && <span className="mute">{`${done}/${task.checklist.length}`}</span>}
        </span>
      </button>
    </article>
  )
})

import { useState } from 'react'
import { useDomain } from '../../store/workspace'
import type { Task, TaskStatus } from '../../types'
import { TaskCard } from './TaskCard'
import { icons } from './ui'
import { Button } from './Button'

const COLUMNS: { id: TaskStatus; label: string }[] = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'review', label: 'Review' },
  { id: 'completed', label: 'Completed' },
]

/** Tasks in one column per status. Dropping a card on another column changes its status;
 * the order inside a column is the query's sort. */
export function TaskBoard({ tasks }: { tasks: Task[] }) {
  const { index, dispatch } = useDomain()
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<TaskStatus | null>(null)
  const drop = (to: TaskStatus) => {
    const task = dragging ? index.tasksById.get(dragging) : undefined
    if (task && task.status !== to) dispatch({ type: 'set-status', taskId: task.id, status: to })
    setDragging(null)
    setOver(null)
  }
  return (
    <div className="task-board">
      {COLUMNS.map((c) => {
        const cards = tasks.filter((t) => t.status === c.id)
        return (
          <section
            key={c.id}
            aria-label={c.label}
            className={`task-column${over === c.id ? ' drop-target' : ''}`}
            onDragOver={(e) => {
              if (!dragging) return
              e.preventDefault()
              if (over !== c.id) setOver(c.id)
            }}
            onDragLeave={() => setOver((prev) => (prev === c.id ? null : prev))}
            onDrop={(e) => {
              e.preventDefault()
              drop(c.id)
            }}
          >
            <header className="task-column-head section-head">
              <i className={`state-icon ${c.id}`} aria-hidden />
              <span>{c.label}</span>
              <span className="mute">{cards.length}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                iconOnly
                aria-label={`New task in ${c.label}`}
                onClick={() => dispatch({ type: 'set-prompt', prompt: 'create-task', status: c.id })}
                icon={icons.plus}
              />
            </header>
            {cards.map((t) => (
              <TaskCard
                key={t.id}
                task={t}
                onDragStart={setDragging}
                onDragEnd={() => {
                  setDragging(null)
                  setOver(null)
                }}
              />
            ))}
          </section>
        )
      })}
    </div>
  )
}

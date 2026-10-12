import { isOverdue } from '../../lib/due'
import type { Task } from '../../types'

/** The due date as a date input in a pill, with a × that clears it; overdue shows in danger. */
export function DuePill({ task, onChange }: { task: Pick<Task, 'dueDate' | 'status'>; onChange: (date: string | null) => void }) {
  return (
    <span className={`pill${isOverdue(task) ? ' overdue' : ''}`}>
      <input type="date" aria-label="Due date" value={task.dueDate ?? ''} onChange={(e) => onChange(e.target.value || null)} />
      {task.dueDate && (
        <button type="button" aria-label="Clear due date" onClick={() => onChange(null)}>
          ×
        </button>
      )}
    </span>
  )
}

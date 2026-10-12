import { useEffect, useState } from 'react'
import { isOverdue } from '../../lib/due'
import type { Task } from '../../types'

/** A date the server takes: typing a year digit by digit passes through 0002, 0020, … */
const complete = (date: string) => Number(date.slice(0, 4)) >= 1000

/** The due date as a date input in a pill, with a × that clears it; overdue shows in danger.
 * The input keeps its own draft and only sends finished dates. */
export function DuePill({ task, onChange }: { task: Pick<Task, 'dueDate' | 'status'>; onChange: (date: string | null) => void }) {
  const [draft, setDraft] = useState(task.dueDate ?? '')
  useEffect(() => setDraft(task.dueDate ?? ''), [task.dueDate])
  return (
    <span className={`pill${isOverdue(task) ? ' overdue' : ''}`}>
      <input
        type="date"
        aria-label="Due date"
        value={draft}
        onChange={(e) => {
          const value = e.target.value
          setDraft(value)
          if (value === '') onChange(null)
          else if (complete(value) && value !== task.dueDate) onChange(value)
        }}
      />
      {task.dueDate && (
        <button
          type="button"
          aria-label="Clear due date"
          onClick={() => {
            setDraft('')
            onChange(null)
          }}
        >
          ×
        </button>
      )}
    </span>
  )
}

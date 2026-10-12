import { useState } from 'react'
import { displayName } from '../../lib/names'
import { useDomain } from '../../store/workspace'
import type { TaskStatus } from '../../types'
import { Dialog } from './Dialog'

const STATUSES: { id: TaskStatus; label: string }[] = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'review', label: 'Review' },
  { id: 'completed', label: 'Completed' },
]

/** The full new-task form: title, description, status, assignees and checklist. Without a
 * title, Create does nothing. */
export function CreateTaskDialog({ onClose }: { onClose(): void }) {
  const { workspace, dispatch } = useDomain()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState<TaskStatus>('backlog')
  const [assignees, setAssignees] = useState<string[]>([])
  const [items, setItems] = useState<string[]>([])
  const [item, setItem] = useState('')
  const toggle = (id: string) => setAssignees((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  const add = () => {
    if (!item.trim()) return
    setItems((prev) => [...prev, item.trim()])
    setItem('')
  }
  return (
    <Dialog label="Create task" onClose={onClose}>
      <form
        className="modal-body create-task"
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim()) return
          // An item still in the field counts too: nothing typed is lost.
          dispatch({ type: 'create-task', title, description, status, assigneeIds: assignees, checklist: [...items, item] })
        }}
      >
        <input autoFocus aria-label="Task title" placeholder="Task title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea aria-label="Description" placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
        <label className="field-row">
          Status
          <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
            {STATUSES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>Assignees</legend>
          {workspace.members.map((m) => (
            <label key={m.id} className="check-row">
              <input type="checkbox" aria-label={displayName(m)} checked={assignees.includes(m.id)} onChange={() => toggle(m.id)} />
              {displayName(m)}
              <span className="mute">{m.kind}</span>
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>Checklist</legend>
          {items.map((t, i) => (
            <div key={`${t}-${i}`} className="check-row">
              <span>{t}</span>
              <button type="button" className="icon-btn" aria-label={`Remove ${t}`} onClick={() => setItems((prev) => prev.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
          ))}
          <div className="composer-row">
            <input
              aria-label="New checklist item"
              placeholder="Add an item"
              value={item}
              onChange={(e) => setItem(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                add()
              }}
            />
            <button type="button" className="btn" onClick={add}>
              Add item
            </button>
          </div>
        </fieldset>
        <div className="composer-row">
          <span />
          <button className="btn primary" type="submit">
            Create
          </button>
        </div>
      </form>
    </Dialog>
  )
}

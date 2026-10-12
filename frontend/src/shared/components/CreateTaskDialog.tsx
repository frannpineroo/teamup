import { useState } from 'react'
import { displayName } from '../../lib/names'
import { PRIORITIES } from '../../lib/priority'
import { useDomain } from '../../store/workspace'
import type { TaskPriority, TaskStatus } from '../../types'
import { Dialog } from './Dialog'
import { LabelPicker } from './LabelPicker'
import { Button } from './Button'

const STATUSES: { id: TaskStatus; label: string }[] = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'review', label: 'Review' },
  { id: 'completed', label: 'Completed' },
]

/** The full new-task form: title, description, status, priority, due date, labels, assignees
 * and checklist. Without a title, Create does nothing. */
export function CreateTaskDialog({ onClose, initialStatus = 'backlog' }: { onClose(): void; initialStatus?: TaskStatus }) {
  const { workspace, dispatch } = useDomain()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState<TaskStatus>(initialStatus)
  const [priority, setPriority] = useState<TaskPriority>('none')
  const [due, setDue] = useState('')
  const [labels, setLabels] = useState<string[]>([])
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
          dispatch({
            type: 'create-task',
            title,
            description,
            status,
            priority,
            dueDate: due || undefined,
            labels,
            assigneeIds: assignees,
            checklist: [...items, item],
          })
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
        <label className="field-row">
          Priority
          <select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
            {PRIORITIES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field-row">
          Due
          <input type="date" aria-label="Due date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <fieldset>
          <legend>Labels</legend>
          <LabelPicker
            selected={labels}
            onAdd={(name) => setLabels((prev) => (prev.some((l) => l.toLowerCase() === name.toLowerCase()) ? prev : [...prev, name]))}
            onRemove={(name) => setLabels((prev) => prev.filter((l) => l.toLowerCase() !== name.toLowerCase()))}
          />
        </fieldset>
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
              <Button
                type="button"
                variant="ghost"
                size="sm"
                iconOnly
                aria-label={`Remove ${t}`}
                onClick={() => setItems((prev) => prev.filter((_, j) => j !== i))}
                icon="×"
              />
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
            <Button type="button" onClick={add}>
              Add item
            </Button>
          </div>
        </fieldset>
        <div className="composer-row">
          <span />
          <Button variant="primary" type="submit">
            Create
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

import { useState } from 'react'
import { displayName } from '../../lib/names'
import { PRIORITIES } from '../../lib/priority'
import { useDomain } from '../../store/workspace'
import type { TaskPriority, TaskStatus } from '../../types'
import { Dialog } from './Dialog'
import { LabelPicker } from './LabelPicker'
import { Button } from './Button'
import { MenuButton } from './MenuButton'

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
  const chosen = workspace.members.filter((m) => assignees.includes(m.id))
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
        <div className="field-row">
          <span>Status</span>
          <MenuButton
            label="Status"
            display={STATUSES.find((s) => s.id === status)!.label}
            value={status}
            options={STATUSES}
            onChange={(next) => setStatus(next as TaskStatus)}
          />
        </div>
        <div className="field-row">
          <span>Priority</span>
          <MenuButton
            label="Priority"
            display={PRIORITIES.find((p) => p.id === priority)!.label}
            value={priority}
            options={PRIORITIES}
            onChange={(next) => setPriority(next as TaskPriority)}
          />
        </div>
        <div className="field-row">
          <span>Assignees</span>
          <MenuButton
            label="Assignees"
            display={chosen.length === 0 ? 'Nobody' : chosen.length > 2 ? `${chosen.length} people` : chosen.map(displayName).join(', ')}
            value={assignees}
            options={workspace.members.map((m) => ({ id: m.id, label: displayName(m), hint: m.kind === 'agent' ? <span className="mute">agent</span> : undefined }))}
            onChange={(next) => setAssignees(next as string[])}
          />
        </div>
        <label className="field-row">
          <span>Due</span>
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

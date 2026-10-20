import { useState } from 'react'
import { displayName } from '../../lib/names'
import type { TaskQuery, TaskSort } from '../../lib/taskQuery'
import { useDomain, useUi } from '../../store/workspace'
import type { TaskStatus } from '../../types'
import { Button } from './Button'

const STATUS: { id: TaskStatus | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'backlog', label: 'Backlog' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'review', label: 'Review' },
  { id: 'completed', label: 'Completed' },
]
const SORT: { id: TaskSort; label: string }[] = [
  { id: 'updated', label: 'Updated' },
  { id: 'priority', label: 'Priority' },
  { id: 'due', label: 'Due date' },
  { id: 'number', label: 'Number' },
]

/** Search, Status, Label, Assignee and Sort over the project's tasks, plus New task. */
export function TaskFilters() {
  const { workspace } = useDomain()
  const { taskQuery: q, dispatch } = useUi()
  const [labelsOpen, setLabelsOpen] = useState(false)
  const set = (patch: Partial<TaskQuery>) => dispatch({ type: 'set-task-query', patch })
  const toggleLabel = (id: string) => set({ labelIds: q.labelIds.includes(id) ? q.labelIds.filter((x) => x !== id) : [...q.labelIds, id] })
  const chosen = q.labelIds.filter((id) => workspace.labels.some((l) => l.id === id)).length
  return (
    <div className="task-filters">
      <input aria-label="Search tasks" placeholder="Search" value={q.search} onChange={(e) => set({ search: e.target.value })} />
      <select className="pill-chip" aria-label="Status" value={q.status} onChange={(e) => set({ status: e.target.value as TaskQuery['status'] })}>
        {STATUS.map((s) => (
          <option key={s.id} value={s.id}>
            Status: {s.label}
          </option>
        ))}
      </select>
      <span style={{ position: 'relative' }}>
        <Button className="pill-chip" type="button" aria-label="Label" aria-expanded={labelsOpen} onClick={() => setLabelsOpen(!labelsOpen)}>
          Label{chosen ? ` · ${chosen}` : ''}
        </Button>
        {labelsOpen && (
          <div className="menu-pop">
            {workspace.labels.length === 0 && <span className="mute">No labels yet.</span>}
            {workspace.labels.map((l) => (
              <label key={l.id} className="check-row">
                <input type="checkbox" aria-label={l.name} checked={q.labelIds.includes(l.id)} onChange={() => toggleLabel(l.id)} />
                {l.name}
              </label>
            ))}
          </div>
        )}
      </span>
      <select className="pill-chip" aria-label="Assignee" value={q.assignee} onChange={(e) => set({ assignee: e.target.value })}>
        <option value="anyone">Anyone</option>
        <option value="me">Me</option>
        <option value="unassigned">Unassigned</option>
        {workspace.members.map((m) => (
          <option key={m.id} value={m.id}>
            {displayName(m)}
          </option>
        ))}
      </select>
      <select className="pill-chip" aria-label="Sort" value={q.sort} onChange={(e) => set({ sort: e.target.value as TaskSort })}>
        {SORT.map((s) => (
          <option key={s.id} value={s.id}>
            Sort: {s.label}
          </option>
        ))}
      </select>
      <button className="pill-chip" onClick={() => set({ group: q.group === 'status' ? 'none' : 'status' })}>Group: {q.group === 'status' ? 'Status' : 'None'}</button>
    </div>
  )
}

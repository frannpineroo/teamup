import { displayName } from '../../lib/names'
import type { TaskQuery, TaskSort } from '../../lib/taskQuery'
import { useDomain, useUi } from '../../store/workspace'
import { MenuButton } from './MenuButton'
import { icons } from './ui'

const SORT: { id: TaskSort; label: string }[] = [
  { id: 'updated', label: 'Updated' },
  { id: 'priority', label: 'Priority' },
  { id: 'due', label: 'Due date' },
  { id: 'number', label: 'Number' },
]

export function TaskFilters() {
  const { workspace } = useDomain()
  const { taskQuery: q, dispatch } = useUi()
  const set = (patch: Partial<TaskQuery>) => dispatch({ type: 'set-task-query', patch })
  const assignees = [
    { id: 'anyone', label: 'Anyone' },
    { id: 'me', label: 'Me' },
    { id: 'unassigned', label: 'Unassigned' },
    ...workspace.members.map(member => ({ id: member.id, label: displayName(member) })),
  ]
  const chosen = q.labelIds.filter(id => workspace.labels.some(label => label.id === id))
  return (
    <div className="task-filters">
      <label className="task-search">
        <span aria-hidden>{icons.search}</span>
        <input
          aria-label="Search"
          placeholder="Search"
          value={q.search}
          onChange={(event) => set({ search: event.target.value })}
        />
      </label>
      <MenuButton
        label="Label"
        display={`Label${chosen.length ? ` · ${chosen.length}` : ''}`}
        value={chosen}
        options={workspace.labels.map(label => ({ id: label.id, label: label.name }))}
        onChange={(labelIds) => set({ labelIds: labelIds as string[] })}
      />
      <MenuButton
        label="Assignee"
        display={assignees.find(option => option.id === q.assignee)?.label ?? 'Anyone'}
        value={q.assignee}
        options={assignees}
        onChange={(assignee) => set({ assignee: assignee as string })}
      />
      <MenuButton
        label="Sort"
        display={`Sort: ${SORT.find(option => option.id === q.sort)!.label}`}
        value={q.sort}
        options={SORT}
        onChange={(sort) => set({ sort: sort as TaskSort })}
      />
    </div>
  )
}

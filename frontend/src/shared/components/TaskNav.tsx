import { dueThisWeek } from '../../lib/due'
import { applySavedFilter, savedFilterOf, type SavedFilter } from '../../lib/taskQuery'
import { useDomain, useUi } from '../../store/workspace'
import { LabelChip } from './LabelChip'
import { SideSection } from './SideSection'
import { icons } from './ui'

export function TaskNav() {
  const { workspace, currentUserId, index, recentTaskIds, taskUnread, openTask, openView } = useDomain()
  const { taskId, taskQuery, dispatch } = useUi()
  const current = savedFilterOf(taskQuery)
  const filters: { id: SavedFilter; label: string; count: number; icon: keyof typeof icons }[] = [
    { id: 'all', label: 'All tasks', count: workspace.tasks.length, icon: 'list' },
    { id: 'mine', label: 'Assigned to me', count: workspace.tasks.filter(t => t.participantIds.includes(currentUserId)).length, icon: 'person' },
    { id: 'week', label: 'Due this week', count: workspace.tasks.filter(t => dueThisWeek(t)).length, icon: 'clock' },
  ]
  return (
    <nav className="task-nav" aria-label="Tasks">
      {filters.map(filter => <button key={filter.id} className={`row${current === filter.id ? ' on' : ''}`} aria-label={filter.label} aria-current={current === filter.id ? 'page' : undefined} onClick={() => { openView('tasks'); dispatch({ type: 'set-task-query', patch: applySavedFilter(taskQuery, filter.id) }) }}>
        {icons[filter.icon]}<span>{filter.label}</span><span className="count">{filter.count}</span>
      </button>)}
      <SideSection id="task-labels" title="Labels">
        {workspace.labels.map(label => <button key={label.id} className={`row${taskQuery.labelIds.includes(label.id) ? ' on' : ''}`} aria-label={label.name} onClick={() => { openView('tasks'); dispatch({ type: 'set-task-query', patch: { labelIds: taskQuery.labelIds.includes(label.id) ? taskQuery.labelIds.filter(id => id !== label.id) : [label.id] } }) }}>
          <LabelChip label={label} /><span className="count">{workspace.tasks.filter(t => t.labelIds.includes(label.id)).length}</span>
        </button>)}
      </SideSection>
      <SideSection id="task-recent" title="Recent">
        {recentTaskIds.map(id => index.tasksById.get(id)).filter(task => task !== undefined).map(task => <button key={task.id} aria-label={`#${task.seq} ${task.title}`} className={`row${taskId === task.id ? ' on' : ''}`} onClick={() => openTask(task.id)}>
          <i className={`state-icon ${task.status}`} aria-hidden /><span className="recent-task-title">{task.title}</span>
          {taskUnread[task.id]?.count > 0 && <i className="unread-dot" aria-label="unread" />}
        </button>)}
      </SideSection>
    </nav>
  )
}

import { groupByStatus } from '../../lib/taskQuery'
import { useDomain, useUi } from '../../store/workspace'
import type { Task } from '../../types'
import { Button } from './Button'
import { TaskRow } from './TaskRow'
import { icons } from './ui'

const LABELS = { review: 'In review', in_progress: 'In progress', backlog: 'Backlog', completed: 'Completed' }

export function TaskGroups({ tasks }: { tasks: Task[] }) {
  const { openTask } = useDomain()
  const { taskQuery, dispatch } = useUi()
  if (taskQuery.group === 'none') return <div className="task-groups">{tasks.map(task => <TaskRow key={task.id} task={task} onOpen={openTask} />)}</div>
  return <div className="task-groups">{groupByStatus(tasks).map(group => <section key={group.status} aria-label={LABELS[group.status]}>
    <header className="section-head task-group-head">
      <i className={`state-icon ${group.status}`} aria-hidden /><h2>{LABELS[group.status]}</h2><span>{group.tasks.length}</span>
      <Button variant="ghost" size="sm" iconOnly icon={icons.plus} aria-label={`New task in ${LABELS[group.status]}`} onClick={() => dispatch({ type: 'set-prompt', prompt: 'create-task', status: group.status })} />
    </header>
    {group.tasks.map(task => <TaskRow key={task.id} task={task} onOpen={openTask} />)}
  </section>)}</div>
}

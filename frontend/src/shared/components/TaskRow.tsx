import { worksOn } from '../../lib/worktrees'
import { memo } from 'react'
import { isOverdue, shortDate } from '../../lib/due'
import { useDomain } from '../../store/workspace'
import type { Task } from '../../types'
import { LabelChip } from './LabelChip'
import { PriorityDot } from './PriorityPill'
import { Avatar } from './ui'

const MAX_LABELS = 3

/** One task on one line: priority, number, title, labels, people, due date, checklist and
 * status. */
export const TaskRow = memo(function TaskRow({ task, onOpen }: { task: Task; onOpen: (id: string) => void }) {
  const { index, workspace } = useDomain()
  const labels = task.labelIds.map((id) => index.labelsById.get(id)).filter((l) => l !== undefined)
  const people = task.participantIds.map((id) => index.membersById.get(id)).filter((m) => m !== undefined)
  const done = task.checklist.filter((c) => c.done).length
  return (
    <button className="task-row task-line row" type="button" aria-label={`#${task.seq} ${task.title}`} onClick={() => onOpen(task.id)}>
      <i className={`state-icon ${task.status}`} aria-hidden />
      <span className="mute">#{task.seq}</span>
      <span className="t-title">{task.title}</span>
      <span className="label-list">
        {labels.slice(0, MAX_LABELS).map((l) => (
          <LabelChip key={l.id} label={l} />
        ))}
        {labels.length > MAX_LABELS && <span className="mute">+{labels.length - MAX_LABELS}</span>}
      </span>
      <span className="people">
        {people.map((m) => (
          <Avatar key={m.id} member={m} />
        ))}
      </span>
      {task.dueDate && <span className={`due${isOverdue(task) ? ' overdue' : ''}`}>{shortDate(task.dueDate)}</span>}
      {task.checklist.length > 0 && <span className="mute">{`${done}/${task.checklist.length}`}</span>}
      {workspace.members.some((m) => worksOn(m, task.id)) && <span className="task-working">Working now</span>}
      {task.pr && <span className="mute">PR #{task.pr.number}</span>}
      <PriorityDot priority={task.priority} />
    </button>
  )
})

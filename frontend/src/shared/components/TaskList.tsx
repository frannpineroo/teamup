import { isOverdue, shortDate } from '../../lib/due'
import { queryTasks } from '../../lib/taskQuery'
import { useDomain, useUi } from '../../store/workspace'
import type { TaskStatus } from '../../types'
import { PriorityDot } from './PriorityPill'
import { SideSection } from './SideSection'
import { Button } from './Button'

const GROUPS: { status: TaskStatus; label: string }[] = [
  { status: 'backlog', label: 'Backlog' },
  { status: 'in_progress', label: 'In progress' },
  { status: 'review', label: 'Review' },
  { status: 'completed', label: 'Completed' },
]

/** Tasks in the sidebar as a tree by status. Follows the center's search, label and assignee
 * filters (not its status filter: the groups already are the statuses). */
export function TaskList() {
  const { workspace, index, currentUserId, openTask } = useDomain()
  const { taskId, taskQuery, dispatch } = useUi()
  const tasks = queryTasks(workspace.tasks, { ...taskQuery, status: 'all' }, { me: currentUserId, labelIds: new Set(index.labelsById.keys()), memberIds: new Set(index.membersById.keys()) })
  return (
    <>
      {GROUPS.map((g) => {
        const rows = tasks.filter((t) => t.status === g.status)
        return (
          <SideSection
            key={g.status}
            id={`tasks-${g.status}`}
            title={`${g.label} · ${rows.length}`}
            defaultOpen={g.status !== 'completed'}
            action={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                iconOnly
                aria-label={`New task in ${g.label}`}
                onClick={() => dispatch({ type: 'set-prompt', prompt: 'create-task', status: g.status })}
                icon="+"
              />
            }
          >
            {rows.length === 0 && <p className="side-empty">None</p>}
            {rows.map((t) => {
              const done = t.checklist.filter((c) => c.done).length
              return (
                <div key={t.id} className="side-row">
                  <button type="button" className={`side-row-main${t.id === taskId ? ' on' : ''}`} aria-label={`#${t.seq} ${t.title}`} onClick={() => openTask(t.id)}>
                    <PriorityDot priority={t.priority} />
                    <span className="mute">#{t.seq}</span>
                    <b>{t.title}</b>
                    <span className="side-row-meta">
                      {t.dueDate ? (
                        <span className={`due${isOverdue(t) ? ' overdue' : ''}`}>{shortDate(t.dueDate)}</span>
                      ) : t.checklist.length > 0 ? (
                        <span className="mute">{`${done}/${t.checklist.length}`}</span>
                      ) : null}
                    </span>
                  </button>
                </div>
              )
            })}
          </SideSection>
        )
      })}
    </>
  )
}

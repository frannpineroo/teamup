import { useDomain, useUi } from '../../store/workspace'
import type { TaskStatus } from '../../types'
import { SideSection } from './SideSection'

const GROUPS: { status: TaskStatus; label: string }[] = [
  { status: 'backlog', label: 'Backlog' },
  { status: 'in_progress', label: 'In progress' },
  { status: 'review', label: 'Review' },
  { status: 'completed', label: 'Completed' },
]

/** Tasks in the sidebar, grouped by status; the open one is marked. */
export function TaskList() {
  const { workspace, openTask } = useDomain()
  const { taskId } = useUi()
  return (
    <>
      {GROUPS.map((g) => {
        const tasks = workspace.tasks.filter((t) => t.status === g.status)
        return (
          <SideSection key={g.status} id={`tasks-${g.status}`} title={`${g.label} · ${tasks.length}`}>
            {tasks.length === 0 && <p className="side-empty">None</p>}
            {tasks.map((t) => (
              <div key={t.id} className="side-row">
                <button type="button" className={`side-row-main${t.id === taskId ? ' on' : ''}`} onClick={() => openTask(t.id)}>
                  <span className="mute">#{t.seq}</span>
                  <b>{t.title}</b>
                </button>
              </div>
            ))}
          </SideSection>
        )
      })}
    </>
  )
}

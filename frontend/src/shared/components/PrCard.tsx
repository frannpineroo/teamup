import { useDomain } from '../../store/workspace'
import type { Task } from '../../types'
import { Button } from './Button'
import { icons } from './ui'
import { VerdictChips } from './VerdictChips'

/** The task's pull request, or Open PR when the task has a branch and no open one. */
export function PrCard({ task, onOpenPr }: { task: Task; onOpenPr(): void }) {
  const { index, openPr, workspaceRole } = useDomain()
  const pr = task.pr ? index.prsById.get(task.pr.id) : undefined
  const open = pr && (pr.state === 'open' || pr.state === 'draft')
  return (
    <section className="block pr-card-block">
      <h2>Pull request</h2>
      {pr && (
        <button type="button" className="pr-card" onClick={() => openPr(pr.number)}>
          <b>
            PR #{pr.number} {pr.title}
          </b>
          <span className={`pr-state ${pr.state}`}>{pr.state}</span>
          <VerdictChips verdicts={pr.verdicts} />
        </button>
      )}
      {!open && task.branch && workspaceRole !== 'guest' && (
        <Button size="sm" icon={icons.review} onClick={onOpenPr}>
          Open PR
        </Button>
      )}
      {!pr && !task.branch && <div className="empty">Give the task a branch to open a PR.</div>}
    </section>
  )
}

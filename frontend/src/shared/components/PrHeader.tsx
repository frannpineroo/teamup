import { useState } from 'react'
import { displayName } from '../../lib/names'
import { useDomain } from '../../store/workspace'
import type { PullRequest, Task } from '../../types'
import { Button } from './Button'
import { RequestChangesDialog } from './RequestChangesDialog'
import { ConfirmDialog } from './settings/ConfirmDialog'
import { VerdictChips } from './VerdictChips'

/** Title, branches, state, task, reviewers and the actions the viewer may take. */
/** `held`: origin has commits the PR does not know yet, so a decision would be stale at once. */
export function PrHeader({ pr, task, commitSha, held = false }: { pr: PullRequest; task?: Task; commitSha: string; held?: boolean }) {
  const { currentUserId, workspaceRole, dispatch, openTask, index } = useDomain()
  const [asking, setAsking] = useState<null | 'changes' | 'merged' | 'close'>(null)
  const canWrite = workspaceRole !== 'guest'
  const isAuthor = pr.authorId === currentUserId
  const canManage = Boolean(task) && canWrite && (isAuthor || workspaceRole === 'owner' || workspaceRole === 'admin')
  const live = pr.state === 'open' || pr.state === 'draft'
  const author = index.membersById.get(pr.authorId)

  return (
    <header className="pr-head">
      <div className="pr-title">
        <span className="mute">#{pr.number}</span>
        {canManage && live ? (
          <input
            key={pr.title}
            aria-label="Pull request title"
            defaultValue={pr.title}
            maxLength={200}
            onBlur={(e) => {
              const title = e.target.value.trim()
              if (title && title !== pr.title) dispatch({ type: 'update-pr', prId: pr.id, patch: { title } })
            }}
          />
        ) : (
          <h1>{pr.title}</h1>
        )}
      </div>
      <div className="pr-meta mute">
        <span>{`${pr.branch} → ${pr.base}`}</span>
        <span className={`pr-state ${pr.state}`}>{pr.state}</span>
        <span>{author ? displayName(author) : pr.authorId}</span>
        {task ? (
          <button type="button" className="linkish" onClick={() => openTask(task.id)}>
            #{task.seq} {task.title}
          </button>
        ) : (
          <span>The task was deleted.</span>
        )}
      </div>
      <VerdictChips verdicts={pr.verdicts} />
      {task && live && canWrite && (
        <div className="pr-actions">
          {!isAuthor && pr.state === 'open' && (
            <>
              <Button variant="primary" size="sm" disabled={held} onClick={() => dispatch({ type: 'decide-review', prId: pr.id, decision: 'accepted', commitSha })}>
                Approve
              </Button>
              <Button size="sm" disabled={held} onClick={() => setAsking('changes')}>
                Request changes
              </Button>
            </>
          )}
          {canManage && (
            <Button size="sm" onClick={() => dispatch({ type: 'update-pr', prId: pr.id, patch: { state: pr.state === 'draft' ? 'open' : 'draft' } })}>
              {pr.state === 'draft' ? 'Ready for review' : 'Convert to draft'}
            </Button>
          )}
          <Button size="sm" onClick={() => setAsking('merged')}>
            Mark merged
          </Button>
          {canManage && (
            <Button size="sm" variant="danger" onClick={() => setAsking('close')}>
              Close
            </Button>
          )}
        </div>
      )}
      {asking === 'changes' && (
        <RequestChangesDialog
          onCancel={() => setAsking(null)}
          onSend={(note) => {
            dispatch({ type: 'decide-review', prId: pr.id, decision: 'rejected', commitSha, note })
            setAsking(null)
          }}
        />
      )}
      {asking === 'merged' && (
        <ConfirmDialog
          label="Mark merged"
          text={`Mark PR #${pr.number} as merged? Its task moves to Completed.`}
          confirm="Mark merged"
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            dispatch({ type: 'mark-merged', prId: pr.id })
            setAsking(null)
          }}
        />
      )}
      {asking === 'close' && (
        <ConfirmDialog
          label="Close"
          text={`Close PR #${pr.number} without merging?`}
          confirm="Close"
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            dispatch({ type: 'update-pr', prId: pr.id, patch: { state: 'closed' } })
            setAsking(null)
          }}
        />
      )}
    </header>
  )
}

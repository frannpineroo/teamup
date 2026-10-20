import { useEffect, useState } from 'react'
import { client } from '../../client'
import type { GitRecentBranch } from '../../client/types'
import { relativeTime } from '../../lib/names'
import { useGitActions } from '../../store/gitActions'
import { useDomain } from '../../store/workspace'
import { GitErrorBanner } from './GitErrorBanner'
import { icons } from './ui'
import { SideSection } from './SideSection'

const LIMIT = 5

/** Desk sidebar: the branches with the newest commits. A row checks the branch out, the
 * same way as the Git panel's branch picker. Hidden without a linked clone. */
export function RecentBranches() {
  const { gitFolder, gitChanges } = useDomain()
  const git = useGitActions()
  const linked = gitFolder.status === 'ready' && gitFolder.folder.state === 'linked'
  const branch = linked ? gitFolder.folder.branch : ''
  const [rows, setRows] = useState<GitRecentBranch[] | null>(null)

  // gitChanges changes on focus and after every git action; a checkout changes the branch.
  useEffect(() => {
    if (!linked) {
      setRows(null)
      return
    }
    let live = true
    client.git.recentBranches(LIMIT).then(
      (list) => live && setRows(list),
      () => live && setRows(null),
    )
    return () => {
      live = false
    }
  }, [linked, branch, gitChanges])

  if (!rows || rows.length === 0) return null
  return (
    <SideSection id="desk-branches" title="Recent branches">
      {rows.map((b) => (
        <div key={b.name} className="side-row">
          <button
            type="button"
            className="row branch-row"
            title={`${b.author} · ${new Date(b.committedAt).toLocaleString()}`}
            aria-current={b.current ? 'true' : undefined}
            disabled={git.busy !== null}
            onClick={() => {
              if (!b.current) void git.checkout(b.name)
            }}
          >
            {icons.branch}
            <span className="branch-name">{b.name}</span>
            {b.current && <span className="branch-current" aria-label="Current branch">{icons.check}</span>}
            <span className="side-row-meta mute">
              {relativeTime(b.committedAt)}
            </span>
          </button>
        </div>
      ))}
      {git.error && <GitErrorBanner error={git.error} onDismiss={git.dismissError} onPull={() => void git.pull()} />}
    </SideSection>
  )
}

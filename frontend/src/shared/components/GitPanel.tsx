import { useGitActions } from '../../store/gitActions'
import { useDomain, useUi } from '../../store/workspace'
import { BranchPicker } from './BranchPicker'
import { ChangesPanel } from './ChangesPanel'
import { GitErrorBanner } from './GitErrorBanner'
import { SyncControls } from './SyncControls'

/** The Git tab: branch, Pull/Push, changes with commit, and open pull requests. */
export function GitPanel({ branch }: { branch: string }) {
  const { gitChanges, openFile, openPr, workspace } = useDomain()
  const { filePath } = useUi()
  const git = useGitActions()
  const prs = workspace.pullRequests.filter((pr) => pr.state !== 'merged')
  return (
    <div className="git-panel">
      {git.error && <GitErrorBanner error={git.error} onDismiss={git.dismissError} onPull={() => void git.pull()} />}
      <div className="git-head">
        <BranchPicker
          branch={branch}
          sync={git.sync}
          busy={git.busy}
          onCheckout={(name) => void git.checkout(name)}
          onCreate={(name) => void git.createBranch(name)}
          onFetch={git.fetch}
        />
        <SyncControls sync={git.sync} busy={git.busy} onPull={() => void git.pull()} onPush={() => void git.push()} />
      </div>
      <ChangesPanel
        changes={gitChanges}
        busy={git.busy}
        selected={filePath}
        onOpen={openFile}
        onCommit={(paths, message) => git.commit(paths, message)}
      />
      {prs.length > 0 && (
        <section className="git-prs" aria-label="Pull requests">
          <h2>Pull requests</h2>
          {prs.map((pr) => (
            <button key={pr.number} type="button" className="side-row-main" onClick={() => openPr(pr.number)}>
              <b>PR #{pr.number}</b>
              <span className="mute">{pr.state}</span>
            </button>
          ))}
        </section>
      )}
    </div>
  )
}

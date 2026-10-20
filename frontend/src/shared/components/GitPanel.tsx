import { useState } from 'react'
import { gitMenu, type GitActionId } from '../../lib/gitMenu'
import { useChangeSelection } from '../../store/changeSelection'
import { useGitActions } from '../../store/gitActions'
import { useDomain, useUi } from '../../store/workspace'
import { BranchPicker } from './BranchPicker'
import { Button } from './Button'
import type { Task } from '../../types'
import { ChangesPanel } from './ChangesPanel'
import { GitErrorBanner } from './GitErrorBanner'
import { OpenPrDialog } from './OpenPrDialog'
import { SplitAction } from './SplitAction'
import { icons } from './ui'

const BUSY: Record<string, string> = { commit: 'Committing…', push: 'Pushing…', pull: 'Pulling…', fetch: 'Fetching…', checkout: 'Switching…' }

/** The Git tab, Orca-style: branch and upstream, the commit message, one split button for
 * every action, the changed files and the open pull requests. */
export function GitPanel({ branch }: { branch: string }) {
  const { gitChanges, openFile, openPr, workspace } = useDomain()
  const { filePath } = useUi()
  const git = useGitActions()
  const selection = useChangeSelection(gitChanges)
  const [message, setMessage] = useState('')
  const [opening, setOpening] = useState<Task | null>(null)
  const branchTask = workspace.tasks.find((t) => t.branch === branch)
  const branchPr = branchTask?.pr
  const openPrReason = !branchTask
    ? 'Not a task branch'
    : branch === workspace.branch
      ? 'This is the base branch'
      : branchPr && (branchPr.state === 'open' || branchPr.state === 'draft')
        ? 'Already has a PR'
        : ''
  const menu = gitMenu({ picked: selection.picked.length, message, sync: git.sync, busy: git.busy, openPr: { reason: openPrReason } })
  const prs = workspace.pullRequests.filter((pr) => pr.state === 'open' || pr.state === 'draft')
  const upstream = git.sync?.upstream ?? ''

  const commit = async () => {
    const ok = await git.commit(selection.picked, message)
    if (ok) setMessage('')
    return ok
  }
  const run = async (id: GitActionId) => {
    if (id === 'commit') await commit()
    else if (id === 'commit-push') {
      if (await commit()) await git.push()
    } else if (id === 'push' || id === 'publish') await git.push()
    else if (id === 'pull') await git.pull()
    else if (id === 'fetch') await git.fetch()
    else if (id === 'open-pr' && branchTask) setOpening(branchTask)
  }

  return (
    <div className="git-panel">
      {git.error && <GitErrorBanner error={git.error} onDismiss={git.dismissError} onPull={() => void git.pull()} />}
      <div className="git-top">
        {branchTask && openPrReason === '' && (
          <Button size="sm" icon={icons.review} onClick={() => setOpening(branchTask)}>
            Open PR
          </Button>
        )}
        <BranchPicker
          branch={branch}
          sync={git.sync}
          busy={git.busy}
          onCheckout={(name) => void git.checkout(name)}
          onCreate={(name) => void git.createBranch(name)}
          onFetch={git.fetch}
        />
        <span className="git-upstream mute" title={upstream || 'no upstream'}>
          {upstream ? `↑${git.sync!.ahead} ↓${git.sync!.behind}` : 'no upstream'}
        </span>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label="Fetch"
          title="Fetch"
          icon={icons.refresh}
          disabled={Boolean(git.busy) || !git.sync?.hasRemote}
          onClick={() => void git.fetch()}
        />
      </div>
      <textarea
        className="git-message"
        aria-label="Message"
        placeholder="Message"
        value={message}
        rows={3}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            if (menu.groups[0][0].reason === '') void commit()
          }
        }}
      />
      <SplitAction suggested={menu.suggested} groups={menu.groups} busyLabel={git.busy ? BUSY[git.busy] : undefined} onRun={(id) => void run(id)} />
      <ChangesPanel
        changes={gitChanges}
        selected={filePath}
        isPicked={selection.isPicked}
        onToggle={selection.toggle}
        onAll={selection.all}
        onNone={selection.none}
        onOpen={openFile}
      />
      {prs.length > 0 && (
        <section className="git-prs" aria-label="Pull requests">
          <div className="section-head">Pull requests<span className="count">{prs.length}</span></div>
          {prs.map((pr) => (
            <button key={pr.number} type="button" className="row git-pr-row" onClick={() => openPr(pr.number)}>
              <span>PR #{pr.number}</span>
              <span className="mute">{pr.state}</span>
            </button>
          ))}
        </section>
      )}
      {opening && <OpenPrDialog task={opening} onClose={() => setOpening(null)} />}
    </div>
  )
}

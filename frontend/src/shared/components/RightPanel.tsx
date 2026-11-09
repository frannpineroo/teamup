import { useMemo, useState, type ReactNode } from 'react'
import { loadRightTab, saveRightTab, type RightTab } from '../../lib/rightPanelPref'
import { useDomain, useUi } from '../../store/workspace'
import { FileTree } from './FileTree'
import { SessionsPanel } from './SessionsPanel'
import { GitPanel } from './GitPanel'
import { LinkRepo } from './LinkRepo'
import { icons } from './ui'
import { Button } from './Button'

/** Right-hand panel: the project's files and its git state, in two tabs. With no linked
 * folder both tabs offer to link one. */
export function RightPanel() {
  const { workspace, openFile, gitTree, reloadGitTree, gitFolder, gitChanges, reloadGit } = useDomain()
  const { filePath } = useUi()
  const [tab, setTab] = useState<RightTab>(loadRightTab)
  const kinds = useMemo(() => Object.fromEntries(gitChanges.map((c) => [c.path, c.kind])), [gitChanges])
  const pick = (next: RightTab) => {
    setTab(next)
    saveRightTab(next)
  }

  let body: ReactNode
  if (tab === 'sessions') {
    body = <SessionsPanel />
  } else if (gitFolder.status === 'loading') {
    body = (
      <div className="tree-state" role="status">
        Loading…
      </div>
    )
  } else if (gitFolder.status === 'error') {
    body = (
      <div className="tree-state" role="alert">
        <p>{gitFolder.message}</p>
        <Button variant="primary" type="button" onClick={reloadGit}>
          Retry
        </Button>
      </div>
    )
  } else if (gitFolder.folder.state !== 'linked') {
    body = <LinkRepo missing={gitFolder.folder.state === 'missing'} />
  } else if (tab === 'git') {
    body = <GitPanel branch={gitFolder.folder.branch} />
  } else {
    body = (
      <>
        {gitTree.status === 'loading' && (
          <div className="tree-state" role="status">
            Loading files…
            <div className="tree-skeleton" aria-hidden>
              <i />
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
        {gitTree.status === 'error' && (
          <div className="tree-state" role="alert">
            <p>Could not load files</p>
            <p>{gitTree.message}</p>
            <Button variant="primary" type="button" onClick={reloadGitTree}>
              Retry
            </Button>
          </div>
        )}
        {gitTree.status === 'ready' && <FileTree root={workspace.files} selected={filePath} kinds={kinds} onOpen={openFile} />}
      </>
    )
  }

  return (
    <aside className="panel right-panel">
      <div className="right-tabs segmented" role="tablist" aria-label="Panel">
        <button type="button" role="tab" aria-label="Files" title="Files" aria-selected={tab === 'files'} onClick={() => pick('files')}>
          {icons.files}
        </button>
        <button type="button" role="tab" aria-label="Git" title="Git" aria-selected={tab === 'git'} onClick={() => pick('git')}>
          {icons.branch}
        </button>
        <button type="button" role="tab" aria-label="Sessions" title="Sessions" aria-selected={tab === 'sessions'} onClick={() => pick('sessions')}>
          {icons.history}
        </button>
      </div>
      <div className="right-body" data-scroll-root>
        {body}
      </div>
    </aside>
  )
}

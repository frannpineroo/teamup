import { useMemo, useState, type ReactNode } from 'react'
import { loadRightTab, saveRightTab, type RightTab } from '../../lib/rightPanelPref'
import { useDomain, useUi } from '../../store/workspace'
import { FileTree } from './FileTree'
import { GitPanel } from './GitPanel'
import { LinkRepo } from './LinkRepo'

/** Right-hand panel: the project's files and its git state, in two tabs. With no linked
 * folder both tabs offer to link one. */
export function RightPanel() {
  const { workspace, openFile, gitTree, reloadGitTree, gitFolder, gitChanges, reloadGit } = useDomain()
  const { filePath } = useUi()
  const [tab, setTab] = useState<RightTab>(loadRightTab)
  const [relinking, setRelinking] = useState(false)
  const kinds = useMemo(() => Object.fromEntries(gitChanges.map((c) => [c.path, c.kind])), [gitChanges])
  const pick = (next: RightTab) => {
    setTab(next)
    saveRightTab(next)
  }

  let body: ReactNode
  if (gitFolder.status === 'loading') {
    body = (
      <div className="tree-state" role="status">
        Loading…
      </div>
    )
  } else if (gitFolder.status === 'error') {
    body = (
      <div className="tree-state" role="alert">
        <p>{gitFolder.message}</p>
        <button className="btn primary" type="button" onClick={reloadGit}>
          Retry
        </button>
      </div>
    )
  } else if (relinking || gitFolder.folder.state !== 'linked') {
    body = <LinkRepo missing={gitFolder.folder.state === 'missing'} onCancel={relinking ? () => setRelinking(false) : undefined} />
  } else if (tab === 'git') {
    body = <GitPanel branch={gitFolder.folder.branch} />
  } else {
    body = (
      <>
        <div className="files-head">
          <button className="btn" type="button" onClick={reloadGit}>
            Refresh
          </button>
          <button className="btn" type="button" onClick={() => setRelinking(true)}>
            Relink folder
          </button>
        </div>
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
            <button className="btn primary" type="button" onClick={reloadGitTree}>
              Retry
            </button>
          </div>
        )}
        {gitTree.status === 'ready' && <FileTree root={workspace.files} selected={filePath} kinds={kinds} onOpen={openFile} />}
      </>
    )
  }

  return (
    <aside className="panel right-panel">
      <div className="right-tabs" role="tablist" aria-label="Right panel">
        <button type="button" role="tab" aria-selected={tab === 'files'} onClick={() => pick('files')}>
          Files
        </button>
        <button type="button" role="tab" aria-selected={tab === 'git'} onClick={() => pick('git')}>
          Git
        </button>
      </div>
      <div className="right-body" data-scroll-root>
        {body}
      </div>
    </aside>
  )
}

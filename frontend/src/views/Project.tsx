import { memo, useCallback, useMemo, useState } from 'react'
import { flattenTree } from '../lib/files'
import { highlightLine } from '../lib/highlight'
import { useVirtualList } from '../lib/virtual'
import { useWorkspace } from '../store/workspace'
import type { GitChange } from '../client/types'
import type { FileNode } from '../types'
import { CodeLines } from '../shared/components/CodeLines'
import { LinkRepo } from '../shared/components/LinkRepo'
import { BranchPicker } from '../shared/components/BranchPicker'
import { ChangesPanel } from '../shared/components/ChangesPanel'
import { GitErrorBanner } from '../shared/components/GitErrorBanner'
import { SyncControls } from '../shared/components/SyncControls'
import { useGitActions } from '../store/gitActions'

export function Project() {
  const {
    workspace,
    filePath,
    openFile,
    dispatch,
    toast,
    gitTree,
    reloadGitTree,
    gitFiles,
    reloadGitFile,
    gitFolder,
    gitChanges,
    reloadGit,
  } = useWorkspace()
  const git = useGitActions()
  const [relinking, setRelinking] = useState(false)
  const fileEntry = filePath ? gitFiles[filePath] : undefined
  const file = filePath && fileEntry?.status === 'ready' ? workspace.fileContents[filePath] : undefined
  const agent = file?.agentNote
    ? workspace.members.find((m) => m.id === file.agentNote!.agentId)
    : undefined

  if (gitFolder.status === 'loading') {
    return (
      <div className="tree-state" role="status">
        Loading…
      </div>
    )
  }
  if (gitFolder.status === 'error') {
    return (
      <div className="tree-state" role="alert">
        <p>{gitFolder.message}</p>
        <button className="btn primary" type="button" onClick={reloadGit}>
          Retry
        </button>
      </div>
    )
  }
  if (relinking || gitFolder.folder.state !== 'linked') {
    return (
      <LinkRepo
        missing={gitFolder.folder.state === 'missing'}
        onCancel={relinking ? () => setRelinking(false) : undefined}
      />
    )
  }

  const kinds: Record<string, GitChange['kind']> = Object.fromEntries(gitChanges.map((c) => [c.path, c.kind]))
  const deleted = gitChanges.filter((c) => c.kind === 'deleted')

  return (
    <div className="tree-wrap">
      <div className="tree" data-scroll-root>
        <div className="tree-head">
          <h2>Project</h2>
          <BranchPicker
            branch={gitFolder.folder.branch}
            sync={git.sync}
            busy={git.busy}
            onCheckout={(name) => void git.checkout(name)}
            onCreate={(name) => void git.createBranch(name)}
            onFetch={git.fetch}
          />
          <SyncControls sync={git.sync} busy={git.busy} onPull={() => void git.pull()} onPush={() => void git.push()} />
          <button className="btn" type="button" onClick={reloadGit}>
            Refresh
          </button>
          <button className="btn" type="button" onClick={() => setRelinking(true)}>
            Change folder
          </button>
        </div>
        {git.error && <GitErrorBanner error={git.error} onDismiss={git.dismissError} onPull={() => void git.pull()} />}
        <ChangesPanel
          changes={gitChanges}
          busy={git.busy}
          selected={filePath}
          onOpen={openFile}
          onCommit={(paths, message) => git.commit(paths, message)}
        />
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
        {gitTree.status === 'ready' && (
          <Tree root={workspace.files} selected={filePath} kinds={kinds} onOpen={openFile} />
        )}
        {deleted.length > 0 && (
          <div className="deleted-files">
            <h2>Deleted</h2>
            {deleted.map((c) => (
              <button
                key={c.path}
                type="button"
                className={filePath === c.path ? 'on' : ''}
                onClick={() => openFile(c.path)}
              >
                {c.path}
                <span className="git-mark deleted">D</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="code-view" data-scroll-root>
        {!filePath && (
          <div className="empty">Select a file to inspect it in context. This is not an editor.</div>
        )}
        {filePath && (fileEntry?.status === 'loading' || !fileEntry) && (
          <div className="code-state" role="status">
            Loading file…
            <div className="code-skeleton" aria-hidden>
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
        {filePath && fileEntry?.status === 'error' && (
          <div className="code-state" role="alert">
            <p>Could not load file</p>
            <p>{fileEntry.message}</p>
            <button className="btn primary" type="button" onClick={() => reloadGitFile(filePath)}>
              Retry
            </button>
          </div>
        )}
        {file && (
          <>
            <header>
              <strong>{file.path}</strong>
              {file.pr ? <span className="pr-state">PR #{file.pr}</span> : <span className="mute">local</span>}
            </header>
            {file.deleted ? (
              <p className="mute">Deleted in your working copy.</p>
            ) : (
              <CodeLines path={file.path} content={file.content} />
            )}

            {file.diff && (
              <div className="diff">
                <h2>Current change</h2>
                <div className="code">
                  {file.diff.map((line, i) => (
                    <div className={`diff-line ${line.type}`} key={`${file.path}-d${i}`}>
                      <span className="mark">{line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}</span>
                      <span>{highlightLine(line.text)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {agent && file.agentNote && (
              <div className="agent-note">
                <b>
                  {agent.name}
                  {agent.label ? ` — ${agent.label}` : ''}
                </b>
                <p>{file.agentNote.text}</p>
                <div className="actions">
                  <button
                    className="btn"
                    type="button"
                    onClick={() => {
                      dispatch({ type: 'open-member', id: agent.id })
                      dispatch({ type: 'focus-composer' })
                    }}
                  >
                    Ask agent
                  </button>
                  <button className="btn" type="button" onClick={() => toast('Reviewing this change in place')}>
                    Review changes
                  </button>
                  <button
                    className="btn primary"
                    type="button"
                    onClick={() => dispatch({ type: 'accept-file', path: file.path })}
                  >
                    Accept
                  </button>
                  <button
                    className="btn danger"
                    type="button"
                    onClick={() => dispatch({ type: 'reject-file', path: file.path })}
                  >
                    Reject
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

const MARK: Record<GitChange['kind'], string> = { modified: 'M', added: 'A', deleted: 'D' }

const TREE_ROW = 24

/** Directories open by default down to this depth; `toggled` holds the ones flipped from it. */
const DEFAULT_OPEN_DEPTH = 2

function Tree({
  root,
  selected,
  kinds,
  onOpen,
}: {
  root: FileNode
  selected: string | null
  kinds: Record<string, GitChange['kind']>
  onOpen: (path: string) => void
}) {
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set())
  const rows = useMemo(
    () => flattenTree(root, (node, depth) => (depth < DEFAULT_OPEN_DEPTH) !== toggled.has(node.path)),
    [root, toggled],
  )
  const estimateSize = useCallback(() => TREE_ROW, [])
  const getKey = useCallback((i: number) => rows[i].node.path, [rows])
  const { listRef, items, totalSize } = useVirtualList({ count: rows.length, estimateSize, getKey })
  const toggle = useCallback(
    (path: string) =>
      setToggled((prev) => {
        const next = new Set(prev)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        return next
      }),
    [],
  )

  return (
    <div ref={listRef} className="tree-list" style={{ height: totalSize }}>
      {items.map(({ index, key, start }) => {
        const { node, depth } = rows[index]
        const open = (depth < DEFAULT_OPEN_DEPTH) !== toggled.has(node.path)
        return (
          <div key={key} className="tree-row" style={{ top: start, height: TREE_ROW }}>
            <TreeRowButton
              node={node}
              depth={depth}
              open={open}
              selected={selected === node.path}
              kind={kinds[node.path]}
              onOpen={onOpen}
              onToggle={toggle}
            />
          </div>
        )
      })}
    </div>
  )
}

const TreeRowButton = memo(function TreeRowButton({
  node,
  depth,
  open,
  selected,
  kind,
  onOpen,
  onToggle,
}: {
  node: FileNode
  depth: number
  open: boolean
  selected: boolean
  kind: GitChange['kind'] | undefined
  onOpen: (path: string) => void
  onToggle: (path: string) => void
}) {
  const pad = `pad-${Math.min(depth, 3)}`
  if (node.kind === 'file') {
    return (
      <button type="button" className={`${pad}${selected ? ' on' : ''}`} onClick={() => onOpen(node.path)}>
        {node.name}
        {kind && <span className={`git-mark ${kind}`}>{MARK[kind]}</span>}
      </button>
    )
  }
  return (
    <button type="button" className={pad} aria-expanded={open} onClick={() => onToggle(node.path)}>
      {open ? '▾' : '▸'} {node.name}
    </button>
  )
})

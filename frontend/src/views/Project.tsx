import { useState } from 'react'
import { highlightLine } from '../lib/highlight'
import { useWorkspace } from '../store/workspace'
import type { GitChange } from '../client/types'
import type { FileNode } from '../types'
import { LinkRepo } from './LinkRepo'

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
      <div className="tree">
        <div className="tree-head">
          <h2>Project</h2>
          <span className="branch" title="Current branch">
            {gitFolder.folder.branch}
          </span>
          <button className="btn" type="button" onClick={reloadGit}>
            Refresh
          </button>
          <button className="btn" type="button" onClick={() => setRelinking(true)}>
            Change folder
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
        {gitTree.status === 'ready' && (
          <Tree node={workspace.files} depth={0} selected={filePath} kinds={kinds} onOpen={openFile} />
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
      <div className="code-view">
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
              <pre className="code">
                {file.content.split('\n').map((line, i) => (
                  <div className="code-line" key={`${file.path}-${i}`}>
                    <span className="gutter">{i + 1}</span>
                    <span className="code-src">{highlightLine(line)}</span>
                  </div>
                ))}
              </pre>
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

function Tree({
  node,
  depth,
  selected,
  kinds,
  onOpen,
}: {
  node: FileNode
  depth: number
  selected: string | null
  kinds: Record<string, GitChange['kind']>
  onOpen: (path: string) => void
}) {
  const [open, setOpen] = useState(depth < 2)

  if (node.kind === 'file') {
    return (
      <button
        type="button"
        className={`pad-${Math.min(depth, 3)}${selected === node.path ? ' on' : ''}`}
        onClick={() => onOpen(node.path)}
      >
        {node.name}
        {kinds[node.path] && <span className={`git-mark ${kinds[node.path]}`}>{MARK[kinds[node.path]]}</span>}
      </button>
    )
  }

  return (
    <div>
      <button
        type="button"
        className={`pad-${Math.min(depth, 3)}`}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? '▾' : '▸'} {node.name}
      </button>
      {open &&
        node.children?.map((child) => (
          <Tree key={child.path} node={child} depth={depth + 1} selected={selected} kinds={kinds} onOpen={onOpen} />
        ))}
    </div>
  )
}

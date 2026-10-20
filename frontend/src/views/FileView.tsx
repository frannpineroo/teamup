import { highlightLine } from '../lib/highlight'
import { AgentNote } from '../shared/components/AgentNote'
import { CodeLines } from '../shared/components/CodeLines'
import { useDomain, useUi } from '../store/workspace'
import { Button } from '../shared/components/Button'

/** A file opened from the right panel, in the center over the current view. Read-only:
 * its content, its current change and an agent's note on it. */
export function FileView() {
  const { workspace, closeFile, gitFiles, reloadGitFile } = useDomain()
  const { filePath } = useUi()
  if (!filePath) return null
  const entry = gitFiles[filePath]
  const file = entry?.status === 'ready' ? workspace.fileContents[filePath] : undefined
  return (
    <div className="file-view" data-scroll-root>
      <header className="file-head">
        <div>
          <h1>{filePath.split('/').pop()}</h1>
          <span className="mute file-path">{filePath}</span>
        </div>
        {file?.pr ? <span className="pr-state">PR #{file.pr}</span> : null}
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          type="button"
          aria-label="Close file"
          title="Close file"
          onClick={closeFile}
          icon="×"
        />
      </header>
      {(!entry || entry.status === 'loading') && (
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
      {entry?.status === 'error' && (
        <div className="code-state" role="alert">
          <p>Could not load file</p>
          <p>{entry.message}</p>
          <Button variant="primary" type="button" onClick={() => reloadGitFile(filePath)}>
            Retry
          </Button>
        </div>
      )}
      {file && (
        <>
          {file.deleted ? <p className="mute">Deleted in your working copy.</p> : <CodeLines path={file.path} content={file.content} />}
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
          <AgentNote file={file} />
        </>
      )}
    </div>
  )
}

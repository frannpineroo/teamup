import { Fragment, useEffect, useState } from 'react'
import { client } from '../../client'
import type { GitDiffLine, PrCompare, PrFile } from '../../client/types'
import { highlightLine } from '../../lib/highlight'
import { useDomain } from '../../store/workspace'
import type { Message, MessageAnchor } from '../../types'
import { Button } from './Button'
import { CommentBox } from './CommentBox'
import { PrComment } from './PrComment'

const MAX_LINES = 2000

export function lineId(path: string, side: 'old' | 'new', line: number): string {
  return `pr-line-${side}-${line}-${path}`
}

/** Where a diff line takes a comment: deleted lines count on the old side, the rest on the new. */
function sideOf(l: GitDiffLine): { side: 'old' | 'new'; line: number } {
  return l.type === 'del' ? { side: 'old', line: l.oldLine ?? 0 } : { side: 'new', line: l.newLine ?? 0 }
}

/** One file of a pull request: its diff against the merge base, line comments on the
 * current head under their line, and comments made on other heads as Outdated. */
export function PrFileDiff({
  file,
  cmp,
  comments,
  taskId,
  target,
}: {
  file: PrFile
  cmp: PrCompare
  comments: Message[]
  /** Without a task (deleted), the diff is read-only. */
  taskId?: string
  target: MessageAnchor | null
}) {
  const { dispatch, workspaceRole } = useDomain()
  const binary = file.additions === null
  const big = (file.additions ?? 0) + (file.deletions ?? 0) > MAX_LINES
  const [open, setOpen] = useState(!big)
  const [lines, setLines] = useState<GitDiffLine[] | null>(null)
  const [error, setError] = useState('')
  const [drafting, setDrafting] = useState<{ side: 'old' | 'new'; line: number } | null>(null)
  const canComment = Boolean(taskId) && workspaceRole !== 'guest'
  const current = comments.filter((m) => m.anchor!.commitSha === cmp.headSha)
  const outdated = comments.filter((m) => m.anchor!.commitSha !== cmp.headSha)

  useEffect(() => {
    if (!open || binary) return
    let live = true
    client.git.diff(file.path, cmp.mergeBase, cmp.headSha).then(
      (l) => live && setLines(l),
      (err) => live && setError(err instanceof Error ? err.message : 'Could not read the diff'),
    )
    return () => {
      live = false
    }
  }, [open, binary, file.path, cmp.mergeBase, cmp.headSha])

  useEffect(() => {
    if (!lines || !target || target.filePath !== file.path) return
    document.getElementById(lineId(file.path, target.side, target.line))?.scrollIntoView?.({ block: 'center' })
  }, [lines, target, file.path])

  return (
    <section className="pr-file" aria-label={file.path}>
      <header className="pr-file-head">
        <button type="button" className="changes-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          {file.path}
        </button>
        {!binary && <span className="mute">{`+${file.additions} −${file.deletions}`}</span>}
      </header>
      {outdated.length > 0 && (
        <section className="pr-outdated" aria-label="Outdated">
          <h3>Outdated</h3>
          {outdated.map((m) => (
            <PrComment key={m.id} message={m} located />
          ))}
        </section>
      )}
      {binary && <p className="mute">Binary file</p>}
      {!binary && !open && big && (
        <Button size="sm" onClick={() => setOpen(true)}>
          Show diff
        </Button>
      )}
      {error && <p className="warn">{error}</p>}
      {open && lines && (
        <div className="code pr-diff">
          {lines.map((l, i) => {
            const at = sideOf(l)
            const here = current.filter((m) => m.anchor!.side === at.side && m.anchor!.line === at.line)
            return (
              <Fragment key={i}>
                <div className={`diff-line pr-line ${l.type}`} id={lineId(file.path, at.side, at.line)}>
                  <button type="button" className="pr-ln" aria-label={`Comment on ${at.side} line ${at.line}`} disabled={!canComment} onClick={() => setDrafting(at)}>
                    {at.line}
                  </button>
                  <span className="mark">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}</span>
                  <span>{highlightLine(l.text)}</span>
                </div>
                {here.map((m) => (
                  <PrComment key={m.id} message={m} />
                ))}
                {drafting && drafting.side === at.side && drafting.line === at.line && taskId && (
                  <CommentBox
                    onCancel={() => setDrafting(null)}
                    onSend={(body) => {
                      dispatch({ type: 'send-task-message', taskId, body, anchor: { filePath: file.path, line: at.line, side: at.side, commitSha: cmp.headSha } })
                      setDrafting(null)
                    }}
                  />
                )}
              </Fragment>
            )
          })}
        </div>
      )}
    </section>
  )
}

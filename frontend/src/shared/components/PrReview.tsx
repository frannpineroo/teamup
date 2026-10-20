import { useEffect, useRef, useState } from 'react'
import { client } from '../../client'
import { errorCode, type PrCompare } from '../../client/types'
import { useMergeDetection } from '../../store/mergeDetection'
import { useDomain, useUi } from '../../store/workspace'
import type { PullRequest } from '../../types'
import { Button } from './Button'
import { LinkRepo } from './LinkRepo'
import { PrComment } from './PrComment'
import { PrFileDiff } from './PrFileDiff'
import { PrHeader } from './PrHeader'

type Load = { status: 'loading' } | { status: 'ready'; cmp: PrCompare } | { status: 'error'; code: string; message: string }

/** One pull request: fetch, compare against the merge base, and every file's diff. */
export function PrReview({ pr }: { pr: PullRequest }) {
  const { gitFolder, index, currentUserId } = useDomain()
  const { prTarget } = useUi()
  const linked = gitFolder.status === 'ready' && gitFolder.folder.state === 'linked'
  const missing = gitFolder.status === 'ready' && gitFolder.folder.state === 'missing'
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  // By ref: a change in the PR list must not read the diff again.
  const detect = useMergeDetection()
  const detectRef = useRef(detect)
  detectRef.current = detect

  useEffect(() => {
    if (!linked) return
    let live = true
    setLoad({ status: 'loading' })
    void (async () => {
      await client.git.fetch().catch(() => {})
      void detectRef.current()
      try {
        const cmp = await client.git.compare(pr.base, pr.branch)
        if (live) setLoad({ status: 'ready', cmp })
      } catch (err) {
        if (live) setLoad({ status: 'error', code: errorCode(err) ?? 'internal', message: err instanceof Error ? err.message : 'Could not read the pull request' })
      }
    })()
    return () => {
      live = false
    }
  }, [linked, pr.base, pr.branch, pr.headSha, attempt])

  const task = pr.taskId ? index.tasksById.get(pr.taskId) : undefined
  const comments = (task?.conversation ?? []).filter((m) => m.anchor)
  const commitSha = load.status === 'ready' ? load.cmp.headSha : pr.headSha
  const files = load.status === 'ready' ? load.cmp.files : []
  const elsewhere = comments.filter((m) => !files.some((f) => f.path === m.anchor!.filePath))

  return (
    <div className="page pr-review">
      <PrHeader pr={pr} task={task} commitSha={commitSha} held={load.status === 'ready' && load.cmp.headSha !== pr.headSha} />
      {!linked && <LinkRepo missing={missing} />}
      {linked && load.status === 'loading' && <p className="mute">Loading…</p>}
      {linked && load.status === 'error' && (
        <div className="pr-warn">
          <p className="warn">
            {load.code === 'branch_not_pushed' ? 'Branch not on origin' : load.code === 'unknown_ref' ? 'Base branch not on origin' : load.message}
          </p>
          {load.code === 'branch_not_pushed' && pr.authorId === currentUserId && gitFolder.status === 'ready' && gitFolder.folder.branch === pr.branch && (
            <Button size="sm" onClick={() => void client.git.push().then(() => setAttempt((n) => n + 1), () => setAttempt((n) => n + 1))}>
              Push
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </Button>
        </div>
      )}
      {linked && load.status === 'ready' && (
        <>
          {load.cmp.headSha !== pr.headSha && <p className="warn">New commits on origin</p>}
          <nav className="pr-files" aria-label="Files">
            {files.map((f) => (
              <a key={f.path} href={`#pr-file-${f.path}`} onClick={(e) => {
                e.preventDefault()
                document.querySelector(`[aria-label="${CSS.escape(f.path)}"]`)?.scrollIntoView?.({ block: 'start' })
              }}>
                <span>{f.path}</span>
                <span className="mute">{f.additions === null ? 'binary' : `+${f.additions} −${f.deletions}`}</span>
              </a>
            ))}
          </nav>
          {files.map((f) => (
            <PrFileDiff key={f.path} file={f} cmp={load.cmp} comments={comments.filter((m) => m.anchor!.filePath === f.path)} taskId={task?.id} target={prTarget} />
          ))}
          {elsewhere.length > 0 && (
            <section className="pr-outdated" aria-label="Outdated">
              <h3>Outdated</h3>
              {elsewhere.map((m) => (
                <PrComment key={m.id} message={m} located />
              ))}
            </section>
          )}
        </>
      )}
    </div>
  )
}

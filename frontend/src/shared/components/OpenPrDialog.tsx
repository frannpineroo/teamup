import { useCallback, useEffect, useState } from 'react'
import { client } from '../../client'
import { errorCode } from '../../client/types'
import { useWorkspace } from '../../store/workspace'
import type { Task } from '../../types'
import { Button } from './Button'
import { Dialog } from './Dialog'

type Phase = { status: 'loading' } | { status: 'ready'; headSha: string } | { status: 'not-pushed' } | { status: 'error'; message: string }

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Could not read the branch')

/** Opens a pull request for the task's branch: title, base (origin's default first) and
 * draft. The head is read from origin after a fetch; an unpushed branch can be pushed here. */
export function OpenPrDialog({ task, onClose }: { task: Task; onClose(): void }) {
  const { dispatch, gitFolder } = useWorkspace()
  const branch = task.branch ?? ''
  const [title, setTitle] = useState(task.title)
  const [base, setBase] = useState('')
  const [bases, setBases] = useState<string[]>([])
  const [draft, setDraft] = useState(false)
  const [phase, setPhase] = useState<Phase>({ status: 'loading' })
  const onBranch = gitFolder.status === 'ready' && gitFolder.folder.branch === branch

  const check = useCallback(
    async (b: string) => {
      setPhase({ status: 'loading' })
      try {
        const cmp = await client.git.compare(b, branch)
        // A head already in the base would be detected as merged at once.
        if (cmp.headSha === cmp.mergeBase) setPhase({ status: 'error', message: `No commits ahead of ${b}` })
        else setPhase({ status: 'ready', headSha: cmp.headSha })
      } catch (err) {
        const code = errorCode(err)
        if (code === 'branch_not_pushed') setPhase({ status: 'not-pushed' })
        else setPhase({ status: 'error', message: code === 'unknown_ref' ? 'Base branch not on origin' : messageOf(err) })
      }
    },
    [branch],
  )

  useEffect(() => {
    let live = true
    void (async () => {
      await client.git.fetch().catch(() => {})
      const [def, all] = await Promise.all([client.git.defaultBase().catch(() => ''), client.git.allBranches().catch(() => [])])
      if (!live) return
      const names = [...new Set(all.map((b) => b.name.replace(/^origin\//, '')))].filter((n) => n !== branch)
      const first = def || names[0] || 'main'
      setBases(names)
      setBase(first)
      await check(first)
    })()
    return () => {
      live = false
    }
  }, [branch, check])

  const push = async () => {
    setPhase({ status: 'loading' })
    try {
      await client.git.push()
      await client.git.fetch().catch(() => {})
      await check(base)
    } catch (err) {
      setPhase({ status: 'error', message: messageOf(err) })
    }
  }

  const create = () => {
    if (phase.status !== 'ready' || !title.trim()) return
    dispatch({ type: 'create-pr', taskId: task.id, title, branch, base, headSha: phase.headSha, draft })
    onClose()
  }

  return (
    <Dialog label="Open PR" onClose={onClose}>
      <div className="modal-body open-pr">
        <h2>Open PR</h2>
        <p className="mute">{`${branch} → ${base || '…'}`}</p>
        <label>
          Title
          <input aria-label="Title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Base
          <input
            aria-label="Base"
            list="open-pr-bases"
            value={base}
            onChange={(e) => setBase(e.target.value.trim())}
            onBlur={() => base && void check(base)}
          />
          <datalist id="open-pr-bases">
            {bases.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </label>
        <label className="check-row">
          <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
          Create as draft
        </label>
        {phase.status === 'not-pushed' && (
          <p className="warn">
            Branch not on origin
            {onBranch && (
              <Button size="sm" onClick={() => void push()}>
                Push
              </Button>
            )}
          </p>
        )}
        {phase.status === 'error' && <p className="warn">{phase.message}</p>}
        <div className="composer-row">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={phase.status !== 'ready' || !title.trim()} onClick={create}>
            Open PR
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

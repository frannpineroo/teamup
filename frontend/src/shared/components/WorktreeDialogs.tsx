import { useEffect, useState, type FormEvent } from 'react'
import { client } from '../../client'
import type { AgentCli, GitBranchRef, Worktree } from '../../client/types'
import { branchFromName, freeBranch } from '../../lib/worktrees'
import { terminal } from '../../store/terminal'
import { useWorkOnTask } from '../../store/workOnTask'
import { worktrees } from '../../store/worktrees'
import { useDomain } from '../../store/workspace'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { WorkWarningDialog } from './WorkOnThis'

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That did not work')

function FormError({ error }: { error: string | null }) {
  return error ? (
    <p className="form-error" role="alert">
      {error}
    </p>
  ) : null
}

/** New worktree: a name and where to start from. With a task it is Work on this, with a name. */
export function NewWorktreeDialog({ onClose }: { onClose: () => void }) {
  const { workspace } = useDomain()
  const [name, setName] = useState('')
  const [base, setBase] = useState('')
  const [taskId, setTaskId] = useState('')
  const [cli, setCli] = useState('')
  const [branches, setBranches] = useState<GitBranchRef[]>([])
  const [clis, setClis] = useState<AgentCli[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const task = workspace.tasks.find((t) => t.id === taskId) ?? null
  const work = useWorkOnTask(task)

  useEffect(() => {
    void client.git.allBranches().then(setBranches, () => {})
    void client.terminal.clis().then((r) => setClis(r.clis.filter((c) => c.installed)), () => {})
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    setError(null)
    if (task) {
      const opened = await work.start(cli, { name: name.trim(), base })
      setBusy(false)
      if (opened) onClose()
      return
    }
    try {
      // A loose worktree gets a branch of its own, never one already in use.
      const known = await client.git.allBranches().catch(() => [])
      const taken = [...known.map((b) => b.name), ...worktrees.getState().map((w) => w.branch)]
      await worktrees.create({ name: name.trim(), branch: freeBranch(branchFromName(name), taken), ...(base ? { base } : {}) })
      onClose()
    } catch (err) {
      setError(message(err))
      setBusy(false)
    }
  }

  if (work.warning) return <WorkWarningDialog work={work} onDone={onClose} />
  return (
    <Dialog label="New worktree" onClose={onClose}>
      <form className="modal-body admin-form" onSubmit={(e) => void submit(e)}>
        <h2>New worktree</h2>
        <label>
          Name
          <input autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Start from
          <select value={base} onChange={(e) => setBase(e.target.value)}>
            <option value="">Default branch</option>
            {branches.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Task
          <select value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            <option value="">No task</option>
            {workspace.tasks.map((t) => (
              <option key={t.id} value={t.id}>{`#${t.seq} ${t.title}`}</option>
            ))}
          </select>
        </label>
        {task && (
          <label>
            Open with
            <select value={cli} onChange={(e) => setCli(e.target.value)}>
              <option value="">Shell</option>
              {clis.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <FormError error={error ?? work.error?.message ?? null} />
        <div className="composer-row">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !name.trim()}>
            Create
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function RenameWorktreeDialog({ worktree, onClose }: { worktree: Worktree; onClose: () => void }) {
  const [name, setName] = useState(worktree.name)
  const [error, setError] = useState<string | null>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void worktrees.rename(worktree.path, name).then(onClose, (err: unknown) => setError(message(err)))
  }
  return (
    <Dialog label="Rename worktree" onClose={onClose}>
      <form className="modal-body admin-form" onSubmit={submit}>
        <h2>Rename worktree</h2>
        <label>
          Name
          <input autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </label>
        <FormError error={error} />
        <div className="composer-row">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!name.trim()}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Links a worktree to a task, which takes the task. Its branch stays as it is. */
export function LinkWorktreeDialog({ worktree, onClose }: { worktree: Worktree; onClose: () => void }) {
  const { workspace, dispatch } = useDomain()
  const [taskId, setTaskId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void worktrees.link(worktree.path, taskId).then(() => {
      dispatch({ type: 'claim-task', taskId })
      onClose()
    }, (err: unknown) => setError(message(err)))
  }
  return (
    <Dialog label="Link to task" onClose={onClose}>
      <form className="modal-body admin-form" onSubmit={submit}>
        <h2>Link to task</h2>
        <label>
          Task
          <select autoFocus value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            <option value="">Choose a task</option>
            {workspace.tasks.map((t) => (
              <option key={t.id} value={t.id}>{`#${t.seq} ${t.title}`}</option>
            ))}
          </select>
        </label>
        <FormError error={error} />
        <div className="composer-row">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!taskId}>
            Link
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

type RemoveConfirm = { worktree: Worktree; lines: string; force: boolean; seen: number; error: string | null; label: string }

/** Removing a worktree with nothing to lose just happens. Otherwise it says what would go. Force
 * covers only changes the user was shown, or a refusal from git they chose to override; Go ends
 * the terminals first and checks the count again. The branch always stays. */
export function useRemoveWorktree() {
  const [confirm, setConfirm] = useState<RemoveConfirm | null>(null)

  const describe = async (worktree: Worktree): Promise<RemoveConfirm> => {
    const changes = await client.worktrees.changes(worktree.path)
    const tabs = terminal.getState().tabs.filter((t) => t.worktree === worktree.path).length
    const lines = [
      changes.uncommitted > 0 && counted(changes.uncommitted, 'uncommitted change', 'uncommitted changes'),
      changes.unpushed > 0 && counted(changes.unpushed, 'unpushed commit', 'unpushed commits'),
      changes.ignored > 0 && `${counted(changes.ignored, 'ignored file', 'ignored files')} (.env and the like)`,
      tabs > 0 && `${counted(tabs, 'terminal', 'terminals')} will close`,
    ]
      .filter(Boolean)
      .join(' · ')
    return { worktree, lines, force: changes.uncommitted > 0, seen: changes.uncommitted, error: null, label: 'Remove' }
  }

  const remove = async (plan: RemoveConfirm) => {
    try {
      await worktrees.remove(plan.worktree.path, plan.force, plan.seen)
      const open = terminal.getState().tabs.filter((t) => t.worktree === plan.worktree.path)
      await Promise.all(open.map((t) => terminal.closeTab(t.id)))
      setConfirm(null)
    } catch (err) {
      const code = (err as { code?: string }).code
      if (code === 'worktree_changed') setConfirm(await describe(plan.worktree))
      else if (code === 'worktree_failed') setConfirm({ ...plan, force: true, error: message(err), label: 'Remove anyway' })
      else setConfirm({ ...plan, error: message(err) })
    }
  }

  const request = (worktree: Worktree) => {
    void (async () => {
      try {
        const plan = await describe(worktree)
        if (plan.lines) setConfirm(plan)
        else await remove(plan)
      } catch (err) {
        setConfirm({ worktree, lines: '', force: false, seen: 0, error: message(err), label: 'Remove' })
      }
    })()
  }

  const dialog = confirm ? (
    <Dialog label="Remove worktree" onClose={() => setConfirm(null)}>
      <div className="modal-body">
        <p>{`Remove ${confirm.worktree.name}? Its branch stays.`}</p>
        {confirm.lines && <p>{confirm.lines}</p>}
        <FormError error={confirm.error} />
        <div className="composer-row">
          <Button type="button" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button type="button" variant="danger" onClick={() => void remove(confirm)}>
            {confirm.label}
          </Button>
        </div>
      </div>
    </Dialog>
  ) : null
  return { request, dialog }
}

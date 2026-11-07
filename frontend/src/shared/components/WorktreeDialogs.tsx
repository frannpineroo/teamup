import { useEffect, useState, type FormEvent } from 'react'
import { client } from '../../client'
import type { AgentCli, GitBranchRef, Worktree } from '../../client/types'
import { branchFor } from '../../lib/taskPrompt'
import { branchFromName, freeBranch } from '../../lib/worktrees'
import { terminal } from '../../store/terminal'
import { useWorkOnTask } from '../../store/workOnTask'
import { useWorktrees, worktrees } from '../../store/worktrees'
import { useDomain } from '../../store/workspace'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { MenuButton } from './MenuButton'
import { WorkWarningDialog } from './WorkOnThis'

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That did not work')

function FormError({ error }: { error: string | null }) {
  return error ? (
    <p className="form-error" role="alert">
      {error}
    </p>
  ) : null
}

/** A task as a menu option or the chosen value; a long title stays in one line. */
const taskLabel = (t: { seq: number; title: string }) => `#${t.seq} ${t.title}`
const shortened = (text: string) => (text.length > 44 ? `${text.slice(0, 43)}…` : text)

/** The tasks a worktree can be for. */
function TaskField({ value, onChange, noneLabel }: { value: string; onChange(id: string): void; noneLabel: string }) {
  const { workspace } = useDomain()
  const open = workspace.tasks.filter((t) => t.status !== 'completed')
  const chosen = open.find((t) => t.id === value)
  return (
    <div className="field-row">
      <span>Task</span>
      <MenuButton
        label="Task"
        display={chosen ? shortened(taskLabel(chosen)) : noneLabel}
        value={value}
        options={[{ id: '', label: noneLabel }, ...open.map((t) => ({ id: t.id, label: taskLabel(t) }))]}
        onChange={(next) => onChange(next as string)}
      />
    </div>
  )
}

/** New worktree: where it goes, and what opens in it. The branch follows the name until written
 * by hand. With a task it is Work on this, so a branch the task already has cannot change. */
export function NewWorktreeDialog({ onClose }: { onClose: () => void }) {
  const { workspace } = useDomain()
  const list = useWorktrees()
  const [name, setName] = useState('')
  const [written, setWritten] = useState<string | null>(null)
  const [base, setBase] = useState('')
  const [taskId, setTaskId] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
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

  const taken = [...branches.map((b) => b.name), ...list.map((w) => w.branch)]
  const suggested = task
    ? branchFor(task.seq, task.title)
    : name.trim()
      ? freeBranch(branchFromName(name), taken)
      : ''
  const branch = task?.branch ?? written ?? suggested
  const agent = picked ?? clis[0]?.id ?? ''
  const agents = [...clis.map((c) => ({ id: c.id, label: c.name })), { id: '', label: 'Shell' }]
  const bases = [{ id: '', label: 'Default branch' }, ...branches.map((b) => ({ id: b.name, label: b.name }))]

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !branch.trim()) return
    setBusy(true)
    setError(null)
    if (task) {
      const opened = await work.start(agent, { name: name.trim(), base, branch: branch.trim() })
      setBusy(false)
      if (opened) onClose()
      return
    }
    try {
      const made = await worktrees.create({ name: name.trim() || branch.trim(), branch: branch.trim(), ...(base ? { base } : {}) })
      await terminal.openTab(agent, 80, 24, undefined, undefined, made.path)
      onClose()
    } catch (err) {
      setError(message(err))
      setBusy(false)
    }
  }

  if (work.warning) return <WorkWarningDialog work={work} onDone={onClose} />
  return (
    <Dialog label="New worktree" onClose={onClose}>
      <form className="modal-body create-task" onSubmit={(e) => void submit(e)}>
        <input autoFocus aria-label="Worktree name" placeholder="Worktree name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <label className="field-row">
          <span>Branch</span>
          <input
            aria-label="Branch"
            placeholder="New branch"
            value={branch}
            readOnly={Boolean(task?.branch)}
            onChange={(e) => setWritten(e.target.value)}
          />
        </label>
        <div className="field-row">
          <span>Start from</span>
          <MenuButton
            label="Start from"
            display={shortened(bases.find((b) => b.id === base)?.label ?? base)}
            value={base}
            options={bases}
            onChange={(next) => setBase(next as string)}
          />
        </div>
        <TaskField value={taskId} onChange={setTaskId} noneLabel="No task" />
        <div className="field-row">
          <span>Agent</span>
          <MenuButton
            label="Agent"
            display={agents.find((a) => a.id === agent)?.label ?? 'Shell'}
            value={agent}
            options={agents}
            onChange={(next) => setPicked(next as string)}
          />
        </div>
        <FormError error={error ?? work.error?.message ?? null} />
        <div className="composer-row">
          <span />
          <Button variant="primary" type="submit" disabled={busy || !branch.trim()}>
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
      <form className="modal-body create-task" onSubmit={submit}>
        <input autoFocus aria-label="Worktree name" placeholder="Worktree name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <FormError error={error} />
        <div className="composer-row">
          <span />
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
  const { dispatch } = useDomain()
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
      <form className="modal-body create-task" onSubmit={submit}>
        <TaskField value={taskId} onChange={setTaskId} noneLabel="Choose a task" />
        <FormError error={error} />
        <div className="composer-row">
          <span />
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
      const open = terminal.getState().layouts.filter((l) => l.worktree === plan.worktree.path)
      await Promise.all(open.map((t) => terminal.closeLayout(t.id)))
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

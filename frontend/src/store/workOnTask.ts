/**
 * Work on this: take the task and open its terminal tab, with a prompt that sets the task up
 * for the agent, in the task's own worktree. The clone itself never changes branch.
 */
import { useCallback, useRef, useState } from 'react'
import { branchFor, taskPrompt } from '../lib/taskPrompt'
import { displayName } from '../lib/names'
import { othersOnTask } from '../lib/worktrees'
import { terminal } from './terminal'
import { mineForTask, worktrees } from './worktrees'
import { useWorkspace } from './workspace'
import type { Task } from '../types'

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Could not create the worktree')

/** These come from New worktree; Work on this uses the task's own. A branch the task already
 * has always wins. */
export type WorkOptions = { name?: string; base?: string; branch?: string }

export function useWorkOnTask(task: Task | null) {
  const { dispatch, index, workspace, currentUserId } = useWorkspace()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; cli: string; options: WorkOptions } | null>(null)
  const [warning, setWarning] = useState<{ name: string; seq: number; branch: string; cli: string; options: WorkOptions } | null>(null)
  const running = useRef(false)

  const open = useCallback(
    async (cli: string, branch: string | null, worktree?: string) => {
      if (!task) return
      const name = (id: string) => {
        const m = index.membersById.get(id)
        return m ? displayName(m) : id
      }
      const where = (a: { filePath: string; line: number }) => `${a.filePath}:${a.line}`
      const pr = task.pr ? index.prsById.get(task.pr.id) : undefined
      const review =
        pr && (pr.state === 'open' || pr.state === 'draft')
          ? {
              number: pr.number,
              branch: pr.branch,
              base: pr.base,
              verdicts: pr.verdicts.map((v) => ({ reviewer: name(v.actorId), decision: v.decision, ...(v.note ? { note: v.note } : {}), stale: v.stale })),
              comments: task.conversation
                .filter((m) => m.anchor && m.anchor.commitSha === pr.headSha)
                .map((m) => ({ location: where(m.anchor!), author: name(m.authorId), body: m.body })),
            }
          : undefined
      const prompt = taskPrompt({
        seq: task.seq,
        title: task.title,
        description: task.description,
        branch,
        checklist: task.checklist,
        messages: task.conversation.map((m) => ({ author: name(m.authorId), at: m.at, body: m.body, ...(m.anchor ? { location: where(m.anchor) } : {}) })),
        review,
      })
      await terminal.openTab(cli, 80, 24, { id: task.id, seq: task.seq, prompt, title: task.title }, task.title, worktree)
    },
    [task, index],
  )

  const run = useCallback(
    /** True once the tab is open. */
    async (cli: string, joining: boolean, options: WorkOptions = {}): Promise<boolean> => {
      if (running.current || !task) return false
      running.current = true
      setBusy(true)
      setError(null)
      setWarning(null)
      try {
        const list = await worktrees.read()
        if (list.length === 0) {
          dispatch({ type: 'claim-task', taskId: task.id })
          await open(cli, null)
          return true
        }
        const target = task.branch ?? (options.branch || branchFor(task.seq, task.title))
        const saveBranch = () => {
          if (!task.branch) dispatch({ type: 'update-task', taskId: task.id, patch: { branch: target } })
        }
        const mine = mineForTask(list, task.id, target)
        if (mine?.taskId && mine.taskId !== task.id) {
          const owner = index.tasksById.get(mine.taskId)
          const whose = owner ? `#${owner.seq}` : 'another task'
          setError({ message: `${target} is already in ${mine.name}, the worktree of ${whose}.`, cli, options })
          return false
        }
        if (mine) {
          if (mine.branch === target) saveBranch()
          if (!mine.main && !mine.taskId) await worktrees.link(mine.path, task.id)
          dispatch({ type: 'claim-task', taskId: task.id })
          await open(cli, mine.branch || null, mine.path)
          return true
        }
        const other = joining ? undefined : othersOnTask(workspace.members, currentUserId, task.id)[0]
        if (other) {
          setWarning({ name: displayName(other.member), seq: task.seq, branch: other.branch, cli, options })
          return false
        }
        const made = await worktrees.create({
          name: options.name || target,
          branch: target,
          ...(options.base ? { base: options.base } : {}),
          taskId: task.id,
        })
        saveBranch()
        dispatch({ type: 'claim-task', taskId: task.id })
        await open(cli, target, made.path)
        return true
      } catch (err) {
        setError({ message: messageOf(err), cli, options })
        return false
      } finally {
        running.current = false
        setBusy(false)
      }
    },
    [task, open, dispatch, index, workspace.members, currentUserId],
  )

  return {
    start: (cli: string, options?: WorkOptions) => run(cli, false, options),
    busy,
    error,
    retry: () => (error ? run(error.cli, false, error.options) : Promise.resolve(false)),
    dismiss: () => setError(null),
    warning,
    /** The user goes ahead on a task a teammate has a worktree for. */
    proceed: () => (warning ? run(warning.cli, true, warning.options) : Promise.resolve(false)),
    cancelWarning: () => setWarning(null),
  }
}

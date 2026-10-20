/**
 * Work on this (fase 11): put the clone on the task's branch, saving a new one on the task,
 * then open the task's terminal tab with a prompt that sets the task up for the agent.
 */
import { useCallback, useRef, useState } from 'react'
import { client } from '../client'
import { branchFor, taskPrompt } from '../lib/taskPrompt'
import { displayName } from '../lib/names'
import { terminal } from './terminal'
import { useWorkspace } from './workspace'
import type { Task } from '../types'

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Could not switch branch')

export function useWorkOnTask(task: Task) {
  const { dispatch, reloadGit, index } = useWorkspace()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; cli: string } | null>(null)
  const running = useRef(false)

  const open = useCallback(
    async (cli: string, branch: string | null) => {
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
      await terminal.openTab(cli, 80, 24, { id: task.id, seq: task.seq, prompt }, task.title)
    },
    [task, index],
  )

  const start = useCallback(
    async (cli: string) => {
      if (running.current) return
      running.current = true
      setBusy(true)
      setError(null)
      try {
        const folder = await client.git.folder()
        if (folder.state !== 'linked') {
          await open(cli, null)
          return
        }
        const target = task.branch ?? branchFor(task.seq, task.title)
        if (folder.branch !== target) {
          try {
            if (task.branch || (await client.git.branches()).includes(target)) await client.git.checkout(target)
            else await client.git.createBranch(target)
          } catch (err) {
            setError({ message: messageOf(err), cli })
            return
          }
          if (!task.branch) dispatch({ type: 'update-task', taskId: task.id, patch: { branch: target } })
          reloadGit()
        }
        await open(cli, target)
      } finally {
        running.current = false
        setBusy(false)
      }
    },
    [task, open, dispatch, reloadGit],
  )

  const openAnyway = useCallback(async () => {
    const pending = error
    if (!pending) return
    setError(null)
    const folder = await client.git.folder().catch(() => null)
    await open(pending.cli, folder?.state === 'linked' ? folder.branch : null)
  }, [error, open])

  return { start, busy, error, openAnyway, dismiss: () => setError(null) }
}

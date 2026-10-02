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
      const prompt = taskPrompt({
        seq: task.seq,
        title: task.title,
        description: task.description,
        branch,
        checklist: task.checklist,
        messages: task.conversation.map((m) => {
          const author = index.membersById.get(m.authorId)
          return { author: author ? displayName(author) : m.authorId, at: m.at, body: m.body }
        }),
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

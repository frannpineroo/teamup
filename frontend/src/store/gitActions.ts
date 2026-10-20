/**
 * Git write actions for Project: sync state, the one action in flight and the last
 * failure. Kept out of workspace.tsx; it reuses the workspace's reloadGit and toast.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { client } from '../client'
import { errorCode, type GitSync } from '../client/types'
import { useMergeDetection } from './mergeDetection'
import { useWorkspace } from './workspace'

export type GitBusy = 'pull' | 'push' | 'commit' | 'checkout' | 'fetch' | null
export type GitActionError = { code: string; message: string }
export type GitActions = {
  sync: GitSync | null
  busy: GitBusy
  error: GitActionError | null
  dismissError(): void
  /** Fetches origin and reloads sync; false when it failed. No toast, no error banner. */
  fetch(): Promise<boolean>
  pull(): Promise<boolean>
  push(): Promise<boolean>
  commit(paths: string[], message: string): Promise<boolean>
  checkout(name: string): Promise<boolean>
  createBranch(name: string): Promise<boolean>
}

// errorCode, not instanceof: ApiError may come from another copy of the client module.
const errorOf = (err: unknown): GitActionError => ({
  code: errorCode(err) ?? 'internal',
  message: err instanceof Error ? err.message : 'That did not go through',
})

export function useGitActions(): GitActions {
  const { reloadGit, toast, gitFolder, gitChanges } = useWorkspace()
  const [sync, setSync] = useState<GitSync | null>(null)
  const [busy, setBusy] = useState<GitBusy>(null)
  const [error, setError] = useState<GitActionError | null>(null)
  const busyRef = useRef<GitBusy>(null)
  const linked = gitFolder.status === 'ready' && gitFolder.folder.state === 'linked'
  const branch = linked ? gitFolder.folder.branch : ''
  const detect = useMergeDetection()

  const reloadSync = useCallback(async () => {
    try {
      const next = await client.git.sync()
      setSync(next)
      void detect()
      return next
    } catch {
      setSync(null)
      return null
    }
  }, [detect])

  // Refresh / terminal commits change gitChanges; a checkout changes the branch.
  useEffect(() => {
    if (linked) void reloadSync()
  }, [linked, branch, gitChanges, reloadSync])

  const run = useCallback(
    async (op: Exclude<GitBusy, null>, action: () => Promise<unknown>, done: () => string): Promise<boolean> => {
      if (busyRef.current) return false
      busyRef.current = op
      setBusy(op)
      setError(null)
      try {
        await action()
        reloadGit()
        await reloadSync()
        toast(done())
        return true
      } catch (err) {
        setError(errorOf(err))
        return false
      } finally {
        busyRef.current = null
        setBusy(null)
      }
    },
    [reloadGit, reloadSync, toast],
  )

  const plural = (n: number) => (n === 1 ? '1 file' : `${n} files`)

  return {
    sync,
    busy,
    error,
    dismissError: () => setError(null),
    fetch: async () => {
      if (busyRef.current) return false
      busyRef.current = 'fetch'
      setBusy('fetch')
      try {
        await client.git.fetch()
        await reloadSync()
        return true
      } catch {
        return false
      } finally {
        busyRef.current = null
        setBusy(null)
      }
    },
    pull: () => run('pull', () => client.git.pull(), () => `Pulled from ${sync?.upstream || 'origin'}`),
    push: () => {
      const upstream = sync?.upstream
      return run('push', () => client.git.push(), () => (upstream ? `Pushed to ${upstream}` : `Published ${branch}`))
    },
    commit: (paths, message) => run('commit', () => client.git.commit(paths, message), () => `Committed ${plural(paths.length)}`),
    checkout: (name) => {
      const local = name.replace(/^origin\//, '')
      return run('checkout', () => client.git.checkout(name), () => `Switched to ${local}`)
    },
    createBranch: (name) => run('checkout', () => client.git.createBranch(name.trim()), () => `Switched to ${name.trim()}`),
  }
}

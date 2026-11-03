/**
 * This device's worktrees of the open project. Lives outside WorkspaceProvider, like the
 * terminal store, so terminal traffic never touches the workspace.
 */
import { useSyncExternalStore } from 'react'
import { client } from '../client'
import type { Worktree } from '../client/types'

let state: Worktree[] = []
const listeners = new Set<() => void>()

function set(next: Worktree[]) {
  state = next
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function useWorktrees(): Worktree[] {
  return useSyncExternalStore(subscribe, () => state)
}

export function resetWorktreesStore() {
  set([])
}

export const worktrees = {
  getState: () => state,

  async reload() {
    set(await client.worktrees.list().catch(() => []))
  },
}

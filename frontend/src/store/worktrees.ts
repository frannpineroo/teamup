/**
 * This device's worktrees of the open project. Lives outside WorkspaceProvider, like the
 * terminal store, so terminal traffic never touches the workspace.
 */
import { useSyncExternalStore } from 'react'
import { client } from '../client'
import type { Worktree, WorktreeInput } from '../client/types'
import { terminal } from './terminal'

let state: Worktree[] = []
const listeners = new Set<() => void>()

function set(next: Worktree[]) {
  state = next
  terminal.setWorktrees(next)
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

  /** Reads the list, and throws when it cannot: that is not the same as having no clone. */
  async read(): Promise<Worktree[]> {
    const list = await client.worktrees.list()
    set(list)
    return list
  },

  /** For the views: a failed read keeps what was known. */
  async reload() {
    await worktrees.read().catch(() => {})
  },

  async create(input: WorktreeInput): Promise<Worktree> {
    const made = await client.worktrees.create(input)
    await worktrees.reload()
    return made
  },

  async rename(path: string, name: string) {
    await client.worktrees.rename(path, name)
    await worktrees.reload()
  },

  async link(path: string, taskId: string) {
    await client.worktrees.link(path, taskId)
    await worktrees.reload()
  },

  async remove(path: string, force: boolean, seen: number) {
    await client.worktrees.remove(path, force, seen)
    await worktrees.reload()
  },
}

/** The worktree that belongs to a task: the one linked to it, else the one on its branch, which
 * git would not let another worktree check out. */
export function mineForTask(list: Worktree[], taskId: string, branch: string): Worktree | undefined {
  return list.find((w) => w.taskId === taskId) ?? list.find((w) => w.branch === branch)
}

/** Where a new terminal goes: the worktree the user is in, while it still exists. */
export function currentWorktree(): string | undefined {
  const path = terminal.getState().selected
  return state.some((w) => w.path === path) ? path : undefined
}

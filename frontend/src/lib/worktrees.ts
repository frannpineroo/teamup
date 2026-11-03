import type { Worktree } from '../client/types'
import type { PresenceWorktree } from '../domain/types'
import type { TerminalTab } from '../store/terminal'
import type { Member } from '../types'

/** What this device tells the team: each worktree, working when a tab runs an agent or is
 * opened for a task, the signal "Working now" has always used. The primary is always there, so
 * it only counts while it has tabs; it has no task of its own and takes it from them. */
export function presenceWorktrees(list: Worktree[], tabs: TerminalTab[]): PresenceWorktree[] {
  const out: PresenceWorktree[] = []
  for (const w of list) {
    const own = tabs.filter((t) => t.worktree === w.path)
    if (w.main && own.length === 0) continue
    const taskId = w.taskId ?? own.find((t) => t.taskId)?.taskId
    out.push({ name: w.name, branch: w.branch, ...(taskId ? { taskId } : {}), working: own.some((t) => t.cli || t.taskId) })
  }
  return out
}

/** Whether this person works on the task right now. A client with no worktree list still says
 * so with `currentTaskId`. */
export function worksOn(member: Member, taskId: string): boolean {
  return (
    member.worktrees?.some((w) => w.working && w.taskId === taskId) === true ||
    (member.state === 'working' && member.currentTaskId === taskId)
  )
}

export function isWorking(member: Member): boolean {
  return member.state === 'working' || member.worktrees?.some((w) => w.working) === true
}

/** Teammates with a worktree for the task. */
export function othersOnTask(members: Member[], me: string, taskId: string): { member: Member; branch: string }[] {
  return members.flatMap((member) =>
    member.id === me
      ? []
      : (member.worktrees ?? []).filter((w) => w.taskId === taskId).map((w) => ({ member, branch: w.branch })),
  )
}

export type TeamWorktree = {
  member: Member
  name: string
  branch: string
  taskId?: string
  status: 'working' | 'idle' | 'loose'
  /** Someone else also has a worktree for this task. */
  sameTask: boolean
}

export function teamWorktrees(members: Member[]): TeamWorktree[] {
  const people = new Map<string, Set<string>>()
  for (const m of members) {
    for (const w of m.worktrees ?? []) {
      if (w.taskId) people.set(w.taskId, (people.get(w.taskId) ?? new Set()).add(m.id))
    }
  }
  return members.flatMap((member) =>
    (member.worktrees ?? []).map((w) => ({
      member,
      name: w.name,
      branch: w.branch,
      ...(w.taskId ? { taskId: w.taskId } : {}),
      status: w.working ? ('working' as const) : w.taskId ? ('idle' as const) : ('loose' as const),
      sameTask: w.taskId ? (people.get(w.taskId)?.size ?? 0) > 1 : false,
    })),
  )
}

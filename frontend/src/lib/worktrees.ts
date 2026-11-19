import type { Worktree } from '../client/types'
import type { PresenceWorktree, PrState } from '../domain/types'
import type { TerminalTab } from '../store/terminal'
import type { Member, Task } from '../types'

/** A tab runs an agent or was opened for a task: the signal "Working now" has always used. */
export function isAgentTab(tab: TerminalTab): boolean {
  return Boolean(tab.cli || tab.taskId)
}

/** What this device tells the team: each worktree, working when one of its tabs is an agent's,
 * and waiting when its agents wait for input and none is working.
 * The primary is always there, so it only counts while it has tabs; it has no task of its own
 * and takes it from them. */
export function presenceWorktrees(list: Worktree[], tabs: TerminalTab[], agentStates: Record<string, 'working' | 'waiting'> = {}): PresenceWorktree[] {
  const out: PresenceWorktree[] = []
  for (const w of list) {
    const own = tabs.filter((t) => t.worktree === w.path)
    if (w.main && own.length === 0) continue
    const taskId = w.taskId ?? own.find((t) => t.taskId)?.taskId
    const agents = own.filter(isAgentTab)
    const waiting = agents.length > 0 && !agents.some((t) => agentStates[t.id] === 'working') && agents.some((t) => agentStates[t.id] === 'waiting')
    out.push({ name: w.name, branch: w.branch, ...(taskId ? { taskId } : {}), working: agents.length > 0, waiting })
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

/** The worktree's work is over, so it offers to go. It never goes on its own. */
export function worktreeDone(task: Task | undefined, prState: PrState | undefined): boolean {
  return task?.status === 'completed' || prState === 'merged'
}

/** The second line of a worktree: its task and branch, or the sha on a detached HEAD. Empty
 * when `name` already says it, as on the primary. */
export function worktreeDetail(worktree: { branch: string; head: string }, task?: { seq: number; title: string }, name?: string): string {
  const where = worktree.branch || worktree.head.slice(0, 7)
  if (task) return `#${task.seq} ${task.title} · ${where}`
  return where === name ? '' : where
}

/** A branch name for a loose worktree, from the name the user gave it. */
export function branchFromName(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9._/-]+/g, '-')
      .replace(/^[-./]+|[-./]+$/g, '') || 'worktree'
  )
}

/** `branch`, or with -2, -3… when that name is taken here or on origin. */
export function freeBranch(branch: string, taken: string[]): string {
  const names = new Set(taken.map((t) => t.replace(/^origin\//, '')))
  let free = branch
  for (let i = 2; names.has(free); i++) free = `${branch}-${i}`
  return free
}

export type TeamWorktree = {
  member: Member
  name: string
  branch: string
  taskId?: string
  status: 'working' | 'waiting' | 'idle' | 'loose'
  /** Someone else also has a worktree for this task. */
  sameTask: boolean
}

export const WORKTREE_STATUS: Record<TeamWorktree['status'], string> = {
  working: 'Agent working',
  waiting: 'Agent waiting',
  idle: 'Idle',
  loose: 'Loose',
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
      status: w.working ? (w.waiting ? ('waiting' as const) : ('working' as const)) : w.taskId ? ('idle' as const) : ('loose' as const),
      sameTask: w.taskId ? (people.get(w.taskId)?.size ?? 0) > 1 : false,
    })),
  )
}

import type { AgentSession } from '../client/types'
export type Scope = 'worktree' | 'project' | 'all'
export function inScope(list: AgentSession[], scope: Scope, ctx: { worktree: string; clone: string; known: string[] }): AgentSession[] {
  if (scope === 'all') return list
  return list.filter((s) => scope === 'worktree' ? Boolean(ctx.worktree) && s.dir === ctx.worktree
    : Boolean(ctx.clone) && (s.dir === ctx.clone || ctx.known.includes(s.dir) || s.dir.startsWith(`${ctx.clone}.worktrees/`)))
}
export function search(list: AgentSession[], q: string): AgentSession[] {
  const query = q.trim().toLowerCase()
  return query ? list.filter((s) => `${s.firstPrompt}\n${s.lastReply}`.toLowerCase().includes(query)) : list
}
export function groupByDir(list: AgentSession[]): { dir: string; name: string; sessions: AgentSession[] }[] {
  const groups = new Map<string, AgentSession[]>()
  for (const s of list) { const group = groups.get(s.dir) ?? []; group.push(s); groups.set(s.dir, group) }
  return [...groups].map(([dir, sessions]) => ({ dir, name: dir.split('/').filter(Boolean).at(-1) ?? dir, sessions: sessions.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)) }))
    .sort((a, b) => Date.parse(b.sessions[0].updatedAt) - Date.parse(a.sessions[0].updatedAt))
}
export function resumeCommand(s: AgentSession): string {
  const quoted = `'${s.dir.replaceAll("'", "'\\''")}'`
  return `cd ${quoted} && ${s.agent === 'claude' ? 'claude --resume' : 'codex resume'} ${s.id}`
}

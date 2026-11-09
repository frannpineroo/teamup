import { useEffect, useMemo, useState } from 'react'
import { client } from '../../client'
import type { AgentClis, AgentSession } from '../../client/types'
import { matchSessions } from '../../lib/sessionMatch'
import { ConfirmDialog } from './settings/ConfirmDialog'
import { activeWorktree, useTerminal } from '../../store/terminal'
import { agentSessions, useAgentSessions } from '../../store/agentSessions'
import { groupByDir, inScope, search, type Scope } from '../../lib/sessionScope'
import { Button } from './Button'
import { SessionRow } from './SessionRow'
import { icons } from './ui'

export function SessionsPanel() {
  const terminalState = useTerminal((s) => s)
  const sessions = useAgentSessions((s) => s)
  const ctx = { worktree: activeWorktree(terminalState), clone: terminalState.known[0] ?? '', known: terminalState.known }
  const [scope, setScope] = useState<Scope>(() => ctx.clone && ctx.worktree ? 'worktree' : 'all')
  const [clis, setClis] = useState<AgentClis | null>(null)
  const [confirm, setConfirm] = useState<AgentSession | null>(null)
  const matches = useMemo(() => matchSessions(terminalState.tabs, sessions.list), [terminalState.tabs, sessions.list])
  const open = async (s: AgentSession) => { if (await agentSessions.open(s) === 'confirm') setConfirm(s) }
  useEffect(() => { let live = true; void client.terminal.clis().then((value) => { if (live) setClis(value) }, () => {}); return () => { live = false } }, [])
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(50)
  useEffect(() => { void agentSessions.load() }, [])
  useEffect(() => { if (!ctx.clone || (!ctx.worktree && scope === 'worktree')) setScope('all') }, [ctx.clone, ctx.worktree, scope])
  useEffect(() => setLimit(50), [scope, query])
  const scoped = inScope(sessions.list, scope, ctx)
  const filtered = search(scoped, query)
  const shown = filtered.slice(0, limit)
  const groups = scope === 'worktree' ? [{ dir: ctx.worktree, name: '', sessions: shown }] : groupByDir(shown)
  return <section className="sessions-panel" aria-label="Sessions">
    <div className="session-toolbar">
      <div className="segmented" role="group" aria-label="Session scope">
        {(['worktree', 'project', 'all'] as const).map((value) => <button key={value} type="button" aria-pressed={scope === value} className={scope === value ? 'on' : ''}
          disabled={value === 'worktree' ? !ctx.clone || !ctx.worktree : value === 'project' ? !ctx.clone : false} onClick={() => setScope(value)}>{value === 'worktree' ? 'Worktree' : value === 'project' ? 'Project' : 'All'}</button>)}
      </div>
      <Button iconOnly variant="ghost" title="Refresh" aria-label="Refresh" icon={icons.refresh} onClick={() => void agentSessions.load()} />
    </div>
    <input type="search" placeholder="Search sessions" aria-label="Search sessions" value={query} onChange={(e) => setQuery(e.target.value)} />
    <div className="session-count mute">{filtered.length} of {scoped.length} sessions</div>
    {sessions.error && <p role="alert">{sessions.error}</p>}
    {sessions.status === 'loading' && sessions.list.length === 0 && <p role="status">Loading…</p>}
    {filtered.length === 0 && sessions.status !== 'loading' && <p className="mute">No sessions</p>}
    {groups.map((group) => <div key={group.dir} className="session-group">
      {scope !== 'worktree' && <header><b>{group.name}</b><span className="mute">{group.dir}</span></header>}
      {group.sessions.map((s) => <SessionRow key={`${s.agent}:${s.id}`} session={s} tabId={matches[s.id]} state={terminalState.agentStates[matches[s.id]] ?? null}
        blockedReason={matches[s.id] ? undefined : s.agent === 'claude' && !s.dirExists ? 'Folder deleted'
          : clis && !clis.clis.some((c) => c.id === s.agent && c.installed) ? `${s.agent === 'claude' ? 'Claude Code' : 'Codex'} not installed` : undefined}
        onOpen={(session) => void open(session)} />)}
    </div>)}
    {filtered.length > limit && <Button variant="ghost" onClick={() => setLimit(limit + 50)}>Show more</Button>}
    {confirm && <ConfirmDialog label="Resume" text="This session changed less than a minute ago and may be open in another terminal. Resume it anyway?"
      confirm="Resume" onCancel={() => setConfirm(null)} onConfirm={() => { const s = confirm; setConfirm(null); void agentSessions.openConfirmed(s) }} />}
  </section>
}

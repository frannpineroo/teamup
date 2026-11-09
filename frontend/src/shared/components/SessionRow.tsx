import { useState } from 'react'
import type { AgentSession } from '../../client/types'
import { relativeTime } from '../../lib/names'
import { resumeCommand } from '../../lib/sessionScope'
import { AgentIcon } from './AgentIcon'
import { AgentState } from './AgentState'
import { MenuButton } from './MenuButton'

export function SessionRow({ session: s, tabId, state, onOpen, blockedReason }: {
  session: AgentSession; tabId?: string; state?: 'working' | 'waiting' | null; onOpen(s: AgentSession): void; blockedReason?: string
}) {
  const [expanded, setExpanded] = useState(false)
  return <article className="session-row" data-session-id={s.id}>
    <div className="session-heading">
      <button type="button" className="session-expand" aria-label="Expand session" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}> {expanded ? '⌄' : '›'} </button>
      <AgentIcon cli={s.agent} />
      {tabId && state && <AgentState state={state} />}
      <button type="button" className="session-title" disabled={Boolean(blockedReason)} onClick={() => onOpen(s)}>{s.firstPrompt || s.id}</button>
      <MenuButton label="Session actions" value="" display="…" options={[
        { id: 'resume', label: 'Resume', disabled: Boolean(blockedReason) }, { id: 'id', label: 'Copy session ID' }, { id: 'command', label: 'Copy resume command' },
      ]} onChange={(action) => {
        if (action === 'resume' && !blockedReason) onOpen(s)
        if (action === 'id') void navigator.clipboard.writeText(s.id)
        if (action === 'command') void navigator.clipboard.writeText(resumeCommand(s))
      }} />
    </div>
    {blockedReason && <div className="session-blocked mute">{blockedReason}</div>}
    <div className="session-reply">{s.lastReply}</div>
    <div className="session-meta mute">
      <span>{s.messages} {s.messages === 1 ? 'message' : 'messages'}</span>
      {s.subagents > 0 && <span>{s.subagents} {s.subagents === 1 ? 'subagent' : 'subagents'}</span>}
      <span>{relativeTime(s.updatedAt)}</span><span>{s.model}</span>
    </div>
    {expanded && <div className="session-details"><p>{s.firstPrompt}</p><p>{s.lastReply}</p><p className="mute">{s.dir}</p><code>{s.id}</code></div>}
  </article>
}

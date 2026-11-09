import type { AgentSession } from '../client/types'
import type { TerminalTab } from '../store/terminal'

/** Association is recomputed: /clear can replace the session inside a live tab. */
export function matchSessions(tabs: TerminalTab[], sessions: AgentSession[]): Record<string, string> {
  const matches: Record<string, string> = {}
  for (const tab of tabs) {
    if (!tab.cli) continue
    const explicit = sessions.find((s) => s.agent === tab.cli && s.id === tab.session)
    const peers = tabs.filter((t) => t.cli === tab.cli && t.worktree === tab.worktree)
    const candidates = sessions.filter((s) => s.agent === tab.cli && (s.id === tab.session ||
      Boolean(tab.worktree) && s.dir === tab.worktree && Date.parse(s.startedAt) >= tab.openedAt - 2000))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    const winner = candidates[0]
    if (!winner || (peers.length > 1 && winner.id !== explicit?.id)) continue
    matches[winner.id] = tab.id
  }
  return matches
}

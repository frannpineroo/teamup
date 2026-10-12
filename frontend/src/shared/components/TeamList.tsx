import { useEffect, useState } from 'react'
import { client } from '../../client'
import type { OrgMember } from '../../client/types'
import type { OrgRole } from '../../domain/types'
import { displayName } from '../../lib/names'
import { isOnline } from '../../lib/privacy'
import { useDomain, useUi } from '../../store/workspace'
import { Presence, UnreadBadge } from './ui'

/** Team in the sidebar: groups (General first), people with their presence, and agents. */
export function TeamList() {
  const { workspace, channels, openChannel, unread, openMember, dispatch, membershipVersion } = useDomain()
  const { channelId, memberId } = useUi()
  const [roles, setRoles] = useState<Record<string, OrgRole>>({})
  useEffect(() => {
    let cancelled = false
    client
      .listWorkspaceMembers(workspace.id)
      .then((members: OrgMember[]) => {
        if (!cancelled) setRoles(Object.fromEntries(members.map((m) => [m.user.id, m.role])))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [workspace.id, membershipVersion])
  const people = workspace.members.filter((m) => m.kind === 'human')
  const agents = workspace.members.filter((m) => m.kind === 'agent')
  const liveCount = workspace.members.filter((m) => isOnline(m.state)).length
  const picked = (id: string) => !channelId && memberId === id

  return (
    <nav className="team-side" aria-label="Conversations">
      <h2 className="channels-head">
        Groups
        <button className="icon-btn side-add" type="button" aria-label="New group" title="New group" onClick={() => dispatch({ type: 'set-prompt', prompt: 'new-group' })}>
          +
        </button>
      </h2>
      {channels.map((c) => (
        <button key={c.id} type="button" className={`person-row channel-row${channelId === c.id ? ' on' : ''}`} onClick={() => openChannel(c.id)}>
          <span className="channel-mark" aria-hidden>
            #
          </span>
          <div>
            <b>{c.title}</b>
          </div>
          <UnreadBadge unread={unread.byThread[c.id]} />
        </button>
      ))}

      <h2>
        People
        <span className="mute"> · {liveCount} online</span>
      </h2>
      {people.map((member) => (
        <button key={member.id} type="button" className={`person-row${picked(member.id) ? ' on' : ''}`} onClick={() => openMember(member.id)}>
          <Presence member={member} />
          <div>
            <b>{displayName(member)}</b>
            <div className="mute">{member.state === 'working' ? member.activity : (roles[member.id] ?? member.activity)}</div>
          </div>
          <UnreadBadge unread={unread.byMember[member.id]} />
        </button>
      ))}

      <h2>Agents</h2>
      {agents.map((member) => (
        <button key={member.id} type="button" className={`person-row${picked(member.id) ? ' on' : ''}`} onClick={() => openMember(member.id)}>
          <Presence member={member} />
          <div>
            <b>{displayName(member)}</b>
            <div className="mute">{member.activity}</div>
          </div>
        </button>
      ))}
      {agents.length === 0 && <div className="empty">No agents yet.</div>}
    </nav>
  )
}

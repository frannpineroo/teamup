import { useEffect, useState } from 'react'
import { client } from '../client'
import type { OrgMember } from '../client/types'
import type { OrgRole } from '../domain/types'
import { isOnline } from '../lib/privacy'
import { displayName } from '../lib/names'
import { useWorkspace } from '../store/workspace'
import { Presence, UnreadBadge } from '../shared/components/ui'
import { ChannelList, ChannelPanel } from '../shared/components/Channels'
import { MemberSession } from '../shared/components/MemberSession'

export function Team() {
  const { workspace, index, memberId, channelId, channels, openChannel, unread, openMember, dispatch, membershipVersion } =
    useWorkspace()
  const channel = channels.find((c) => c.id === channelId)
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
  const selected = channel ? undefined : index.membersById.get(memberId ?? people[0]?.id ?? '')
  const liveCount = workspace.members.filter((m) => isOnline(m.state)).length
  return (
    <div className="team-layout">
      <nav className="team-list" aria-label="Conversations">
        <ChannelList
          channels={channels}
          selectedId={channel?.id ?? null}
          onOpen={openChannel}
          onNew={() => dispatch({ type: 'set-prompt', prompt: 'new-group' })}
          unread={unread}
        />

        <h2 style={{ marginTop: 18 }}>
          People
          <span className="mute"> · {liveCount} online</span>
        </h2>
        {people.map((member) => (
          <button
            key={member.id}
            type="button"
            className={`person-row${selected?.id === member.id ? ' on' : ''}`}
            onClick={() => openMember(member.id)}
          >
            <Presence member={member} />
            <div>
              <b>{displayName(member)}</b>
              <div className="mute">{member.state === 'working' ? member.activity : (roles[member.id] ?? member.activity)}</div>
            </div>
            <UnreadBadge unread={unread.byMember[member.id]} />
          </button>
        ))}

        <h2 style={{ marginTop: 18 }}>Agents</h2>
        {agents.map((member) => (
          <button
            key={member.id}
            type="button"
            className={`person-row${selected?.id === member.id ? ' on' : ''}`}
            onClick={() => openMember(member.id)}
          >
            <Presence member={member} />
            <div>
              <b>{displayName(member)}</b>
              <div className="mute">{member.activity}</div>
            </div>
          </button>
        ))}
        {agents.length === 0 && <div className="empty">No agents yet.</div>}

      </nav>

      {channel && <ChannelPanel channel={channel} />}
      {selected && <MemberSession member={selected} />}
    </div>
  )
}

export { composerRenderCount as directComposerRenderCount } from '../shared/components/Conversation'

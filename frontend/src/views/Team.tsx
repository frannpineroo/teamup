import { ChannelPanel } from '../shared/components/Channels'
import { MemberSession } from '../shared/components/MemberSession'
import { useDomain, useUi } from '../store/workspace'

/** Team: the group conversation or the person picked in the sidebar. */
export function Team() {
  const { workspace, index, channels } = useDomain()
  const { memberId, channelId } = useUi()
  const channel = channels.find((c) => c.id === channelId)
  const firstPerson = workspace.members.find((m) => m.kind === 'human')
  const member = channel ? undefined : index.membersById.get(memberId ?? firstPerson?.id ?? '')
  return (
    <div className="team-center">
      {channel && <ChannelPanel channel={channel} />}
      {member && <MemberSession member={member} />}
    </div>
  )
}

export { composerRenderCount as directComposerRenderCount } from '../shared/components/Conversation'

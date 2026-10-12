import { displayName } from '../../lib/names'
import { isOnline } from '../../lib/privacy'
import { useDomain } from '../../store/workspace'
import { SideSection } from './SideSection'
import { Presence } from './ui'

/** Desk sidebar: the other people online now and what they work on. A row opens them in
 * Team. */
export function ConnectedList() {
  const { workspace, index, currentUserId, openMember } = useDomain()
  const people = workspace.members
    .filter((m) => m.kind === 'human' && m.id !== currentUserId && isOnline(m.state))
    .sort((a, b) => displayName(a).localeCompare(displayName(b)))
  return (
    <SideSection id="desk-connected" title={`Connected · ${people.length}`}>
      {people.length === 0 && <p className="side-empty">Nobody else online.</p>}
      {people.map((m) => {
        const task = m.currentTaskId ? index.tasksById.get(m.currentTaskId) : undefined
        return (
          <div key={m.id} className="side-row">
            <button type="button" className="side-row-main connected-row" onClick={() => openMember(m.id)}>
              <Presence member={m} />
              <span className="connected-text">
                <b>{displayName(m)}</b>
                <span className="mute">{task ? `#${task.seq} ${task.title}` : m.activity}</span>
              </span>
            </button>
          </div>
        )
      })}
    </SideSection>
  )
}

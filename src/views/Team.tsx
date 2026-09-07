import { isOnline } from '../lib/privacy'
import { displayName, memberCaption } from '../lib/names'
import { useWorkspace } from '../store/workspace'
import { Avatar, Bar, Presence } from '../components/ui'

export function Team() {
  const { workspace, memberId, openMember, openTask, openFile, dispatch } = useWorkspace()
  const people = workspace.members.filter((m) => m.kind === 'human')
  const agents = workspace.members.filter((m) => m.kind === 'agent')
  const selected = workspace.members.find((m) => m.id === (memberId ?? people[0]?.id))
  const task = selected?.currentTaskId
    ? workspace.tasks.find((t) => t.id === selected.currentTaskId)
    : undefined
  const liveCount = workspace.members.filter((m) => isOnline(m.state)).length

  return (
    <div className="team-layout">
      <div className="team-list">
        <h2>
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
              <div className="mute">{member.activity}</div>
            </div>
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
      </div>

      {selected && (
        <div className="session">
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <Avatar member={selected} large />
            <div>
              <h1>{displayName(selected)}</h1>
              <p className="lead">
                {memberCaption(selected)} · {selected.state}
              </p>
            </div>
          </div>

          <div className="facts">
            <div>
              <b>Now</b>
              <span>{selected.activity}</span>
            </div>
            {task && (
              <div>
                <b>Working on</b>
                <button className="linkish" type="button" onClick={() => openTask(task.id)}>
                  {task.title}
                </button>
              </div>
            )}
            {selected.progress != null && (
              <div>
                <b>Progress</b>
                <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Bar value={selected.progress} /> {selected.progress}%
                </span>
              </div>
            )}
            {selected.files && selected.files.length > 0 && (
              <div>
                <b>Files</b>
                <span>
                  {selected.files.map((path, i) => (
                    <span key={path}>
                      {i > 0 ? ', ' : ''}
                      <button className="linkish" type="button" onClick={() => openFile(path)}>
                        {path.split('/').pop()}
                      </button>
                    </span>
                  ))}
                </span>
              </div>
            )}
            {selected.notes && selected.notes.length > 0 && (
              <div>
                <b>Activity</b>
                <span>{selected.notes.join(' · ')}</span>
              </div>
            )}
          </div>

          {selected.kind === 'agent' && (
            <div className="actions">
              <button
                className="btn"
                type="button"
                onClick={() => dispatch({ type: 'focus-composer' })}
              >
                Ask
              </button>
              <button
                className="btn"
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'agent-state',
                    agentId: selected.id,
                    state: selected.state === 'paused' ? 'working' : 'paused',
                    activity: selected.state === 'paused' ? 'Resumed' : 'Paused',
                  })
                }
              >
                {selected.state === 'paused' ? 'Resume' : 'Pause'}
              </button>
              <button
                className="btn danger"
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'agent-state',
                    agentId: selected.id,
                    state: 'idle',
                    activity: 'Stopped',
                  })
                }
              >
                Stop
              </button>
              {selected.files?.[0] && (
                <button
                  className="btn primary"
                  type="button"
                  onClick={() => dispatch({ type: 'review-file', path: selected.files![0] })}
                >
                  Review changes
                </button>
              )}
            </div>
          )}

          {selected.kind === 'human' && (
            <div className="actions">
              <button
                className="btn"
                type="button"
                onClick={() => dispatch({ type: 'focus-composer' })}
              >
                Message
              </button>
              {task && (
                <button className="btn" type="button" onClick={() => openTask(task.id)}>
                  Open task
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

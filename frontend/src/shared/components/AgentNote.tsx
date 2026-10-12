import { useDomain } from '../../store/workspace'
import type { ProjectFile } from '../../types'

/** An agent's note on a changed file, with the ways to answer it. */
export function AgentNote({ file }: { file: ProjectFile }) {
  const { workspace, dispatch, toast } = useDomain()
  const note = file.agentNote
  const agent = note ? workspace.members.find((m) => m.id === note.agentId) : undefined
  if (!note || !agent) return null
  return (
    <div className="agent-note">
      <b>
        {agent.name}
        {agent.label ? ` — ${agent.label}` : ''}
      </b>
      <p>{note.text}</p>
      <div className="actions">
        <button
          className="btn"
          type="button"
          onClick={() => {
            dispatch({ type: 'open-member', id: agent.id })
            dispatch({ type: 'focus-composer' })
          }}
        >
          Ask agent
        </button>
        <button className="btn" type="button" onClick={() => toast('Reviewing this change in place')}>
          Review changes
        </button>
        <button className="btn primary" type="button" onClick={() => dispatch({ type: 'accept-file', path: file.path })}>
          Accept
        </button>
        <button className="btn danger" type="button" onClick={() => dispatch({ type: 'reject-file', path: file.path })}>
          Reject
        </button>
      </div>
    </div>
  )
}

import { statusLabel } from '../lib/names'
import { useWorkspace } from '../store/workspace'
import { Bar, MemberChip, TestMark } from '../components/ui'
import type { Task, TaskStatus } from '../types'

const NEXT: TaskStatus[] = ['backlog', 'in_progress', 'review', 'completed']

export function TaskDetail({ task }: { task: Task }) {
  const { workspace, dispatch, openFile, openMember, openPr } = useWorkspace()

  return (
    <div className="page">
      <button className="back" type="button" onClick={() => dispatch({ type: 'close-task' })}>
        ← Tasks
      </button>

      <div className="task-head">
        <div>
          <h1>{task.title}</h1>
          <div className="pills">
            {NEXT.map((status) => (
              <button
                key={status}
                className={`pill${task.status === status ? ' on' : ''}`}
                type="button"
                onClick={() => dispatch({ type: 'set-status', taskId: task.id, status })}
              >
                {statusLabel(status)}
              </button>
            ))}
            {task.branch && <span className="pill">{task.branch}</span>}
            {task.pr && (
              <button className="pill" type="button" onClick={() => openPr(task.pr!.number)}>
                PR #{task.pr.number}
              </button>
            )}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <Bar value={task.progress} />
          <div className="mute" style={{ marginTop: 6 }}>
            {task.progress}%
          </div>
        </div>
      </div>

      <section className="block">
        <h2>What’s going on</h2>
        <p>{task.description}</p>
      </section>

      <section className="block">
        <h2>Participants</h2>
        <div className="people">
          {task.participantIds.map((id) => {
            const member = workspace.members.find((m) => m.id === id)
            if (!member) return null
            return <MemberChip key={id} member={member} onClick={() => openMember(member.id)} />
          })}
          <button className="chip" type="button" onClick={() => dispatch({ type: 'set-prompt', prompt: 'assign-person' })}>
            Assign person
          </button>
          <button className="chip" type="button" onClick={() => dispatch({ type: 'set-prompt', prompt: 'assign-agent' })}>
            Assign agent
          </button>
        </div>
      </section>

      {task.remaining.length > 0 && (
        <section className="block">
          <h2>Still open</h2>
          {task.remaining.map((item) => (
            <div className="remain" key={item}>
              <i />
              <span>{item}</span>
            </div>
          ))}
        </section>
      )}

      <section className="block">
        <h2>Files</h2>
        {task.files.length === 0 && <div className="empty">No files linked yet.</div>}
        {task.files.map((path) => (
          <button key={path} className="file-meta-row" type="button" onClick={() => openFile(path)}>
            <b>{path}</b>
            <span className="mute">open</span>
          </button>
        ))}
      </section>

      <section className="block">
        <h2>Changes</h2>
        {task.changes.length === 0 && <div className="empty">No diff in this task yet.</div>}
        {task.changes.map((change) => (
          <button key={change.file} className="change-row" type="button" onClick={() => openFile(change.file)}>
            <div>
              <b>{change.file.split('/').pop()}</b>
              <div className="mute">{change.summary}</div>
            </div>
            <span className="mute">
              +{change.additions} −{change.deletions}
            </span>
          </button>
        ))}
      </section>

      <section className="block">
        <h2>Tests</h2>
        {task.tests.length === 0 && <div className="empty">No tests recorded.</div>}
        {task.tests.map((test) => (
          <div className="test-row" key={test.name}>
            <span>{test.name}</span>
            <TestMark status={test.status} />
          </div>
        ))}
      </section>

      <section className="block">
        <h2>Activity</h2>
        {task.activity.map((event) => (
          <div className="file-meta-row" key={event.id}>
            <span>
              <b>{workspace.members.find((m) => m.id === event.actorId)?.name ?? event.actorId}</b>{' '}
              <span className="mute">{event.text}</span>
            </span>
          </div>
        ))}
      </section>

    </div>
  )
}

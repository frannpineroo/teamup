import { useEffect, useRef, useState } from 'react'
import { client } from '../client'
import { CliMenu } from '../components/CliMenu'
import { displayName } from '../lib/names'
import { terminal } from '../store/terminal'
import { useWorkOnTask } from '../store/workOnTask'
import { useWorkspace } from '../store/workspace'
import { Avatar, Bar, MemberChip, StatusBadge, TestMark } from '../components/ui'
import type { Task, TaskStatus } from '../types'

const NEXT: TaskStatus[] = ['backlog', 'in_progress', 'review', 'completed']

export function TaskDetail({ task }: { task: Task }) {
  const { index, dispatch, openFile, openMember, openPr } = useWorkspace()

  return (
    <div className="page">
      <button className="back" type="button" onClick={() => dispatch({ type: 'close-task' })}>
        ← Tasks
      </button>

      <div className="task-head">
        <div>
          <input
            key={task.title}
            className="task-title-input"
            aria-label="Task title"
            defaultValue={task.title}
            onBlur={(e) => {
              if (e.target.value !== task.title) {
                dispatch({ type: 'update-task', taskId: task.id, patch: { title: e.target.value } })
              }
            }}
          />
          <div className="pills">
            {NEXT.map((status) => (
              <button
                key={status}
                className={`pill${task.status === status ? ' on' : ''}`}
                type="button"
                onClick={() => dispatch({ type: 'set-status', taskId: task.id, status })}
              >
                <StatusBadge status={status} />
              </button>
            ))}
            <input
              key={task.branch ?? ''}
              className="pill"
              aria-label="Branch"
              placeholder="branch"
              defaultValue={task.branch ?? ''}
              onBlur={(e) => {
                const branch = e.target.value.trim() || null
                if (branch !== (task.branch ?? null)) {
                  dispatch({ type: 'update-task', taskId: task.id, patch: { branch } })
                }
              }}
            />
            <WorkOnThis key={task.id} task={task} />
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

      <WorkingOnThis taskId={task.id} />

      <section className="block">
        <h2>What’s going on</h2>
        <textarea
          key={task.description}
          className="task-description"
          aria-label="Description"
          placeholder="Add a description"
          defaultValue={task.description}
          onBlur={(e) => {
            if (e.target.value !== task.description) {
              dispatch({ type: 'update-task', taskId: task.id, patch: { description: e.target.value } })
            }
          }}
        />
      </section>

      <section className="block">
        <h2>Participants</h2>
        <div className="people">
          {task.participantIds.map((id) => {
            const member = index.membersById.get(id)
            if (!member) return null
            return (
              <span key={id} className="assignee">
                <MemberChip member={member} onClick={() => openMember(member.id)} />
                <button
                  className="chip"
                  type="button"
                  aria-label={`Unassign ${member.name}`}
                  onClick={() => dispatch({ type: 'unassign', taskId: task.id, memberId: id })}
                >
                  ×
                </button>
              </span>
            )
          })}
          <button className="chip" type="button" onClick={() => dispatch({ type: 'set-prompt', prompt: 'assign-person' })}>
            Assign person
          </button>
          <button className="chip" type="button" onClick={() => dispatch({ type: 'set-prompt', prompt: 'assign-agent' })}>
            Assign agent
          </button>
        </div>
      </section>

      <section className="block">
        <h2>Checklist</h2>
        <ul className="checklist">
          {task.checklist.map((item, index) => (
            <li className="remain" key={item.id}>
              <input
                type="checkbox"
                aria-label={`Done: ${item.text}`}
                checked={item.done}
                onChange={(e) => dispatch({ type: 'update-checklist-item', itemId: item.id, patch: { done: e.target.checked } })}
              />
              <input
                key={item.text}
                aria-label="Checklist item"
                defaultValue={item.text}
                onBlur={(e) => {
                  if (e.target.value !== item.text) {
                    dispatch({ type: 'update-checklist-item', itemId: item.id, patch: { text: e.target.value } })
                  }
                }}
              />
              <button
                className="chip"
                type="button"
                aria-label={`Move up: ${item.text}`}
                disabled={index === 0}
                onClick={() => dispatch({ type: 'move-checklist-item', taskId: task.id, itemId: item.id, toIndex: index - 1 })}
              >
                ↑
              </button>
              <button
                className="chip"
                type="button"
                aria-label={`Move down: ${item.text}`}
                disabled={index === task.checklist.length - 1}
                onClick={() => dispatch({ type: 'move-checklist-item', taskId: task.id, itemId: item.id, toIndex: index + 1 })}
              >
                ↓
              </button>
              <button
                className="chip"
                type="button"
                aria-label={`Remove: ${item.text}`}
                onClick={() => dispatch({ type: 'remove-checklist-item', itemId: item.id })}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <input
          aria-label="Add checklist item"
          placeholder="Add item"
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            dispatch({ type: 'add-checklist-item', taskId: task.id, text: e.currentTarget.value })
            e.currentTarget.value = ''
          }}
        />
      </section>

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
              <b>{index.membersById.get(event.actorId)?.name ?? event.actorId}</b>{' '}
              <span className="mute">{event.text}</span>
            </span>
          </div>
        ))}
      </section>

    </div>
  )
}

/** Opens a terminal tab for this task with the picked CLI, or brings up the one that is
 * already open. Its owner shows as working on the task while that tab lives. */
function WorkOnThis({ task }: { task: Task }) {
  const [supported, setSupported] = useState(false)
  const [menu, setMenu] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const work = useWorkOnTask(task)
  useEffect(() => {
    let live = true
    void client.terminal.supported().then(
      (ok) => live && setSupported(ok),
      () => {},
    )
    return () => {
      live = false
    }
  }, [])
  if (!supported) return null
  return (
    <span className="work-on-this">
      <button
        ref={button}
        className="pill"
        type="button"
        aria-haspopup="menu"
        aria-expanded={menu}
        disabled={work.busy}
        onClick={() => {
          if (!terminal.focusTask(task.id)) setMenu(!menu)
        }}
      >
        {work.busy ? 'Preparing…' : 'Work on this'}
      </button>
      {menu && button.current && (
        <CliMenu
          anchor={button.current}
          onClose={() => setMenu(false)}
          onPick={(cli) => {
            setMenu(false)
            void work.start(cli)
          }}
        />
      )}
      {work.error && (
        <span className="work-error" role="alert">
          <span>{work.error.message}</span>
          <button className="btn" type="button" onClick={() => void work.openAnyway()}>
            Open anyway
          </button>
          <button className="btn" type="button" onClick={work.dismiss}>
            Cancel
          </button>
        </span>
      )}
    </span>
  )
}

/** Teammates (and the viewer) whose presence says they work on this task right now. */
function WorkingOnThis({ taskId }: { taskId: string }) {
  const { workspace } = useWorkspace()
  const working = workspace.members.filter((m) => m.state === 'working' && m.currentTaskId === taskId)
  if (working.length === 0) return null
  return (
    <section className="block working-on-this">
      {working.map((m) => {
        const cli = m.activity.split(' with ')[1]
        return (
          <div key={m.id} className="working-row">
            <Avatar member={m} />
            <span>{`${displayName(m)} is working on this${cli ? ` with ${cli}` : ''}`}</span>
          </div>
        )
      })}
    </section>
  )
}

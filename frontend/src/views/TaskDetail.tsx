import { useEffect, useState } from 'react'
import { OpenPrDialog } from '../shared/components/OpenPrDialog'
import { PrCard } from '../shared/components/PrCard'
import { TaskThread } from '../shared/components/TaskThread'
import { WorkingOnThis, WorkOnThis } from '../shared/components/WorkOnThis'
import { DuePill } from '../shared/components/DuePill'
import { PriorityPill } from '../shared/components/PriorityPill'
import { TaskLabels } from '../shared/components/TaskLabels'
import { assignments } from '../store/assignments'
import { useWorkspace } from '../store/workspace'
import { Bar, icons, MemberChip, StatusBadge, TestMark } from '../shared/components/ui'
import type { Task, TaskStatus } from '../types'
import { Button } from '../shared/components/Button'

const NEXT: TaskStatus[] = ['backlog', 'in_progress', 'review', 'completed']

export function TaskDetail({ task }: { task: Task }) {
  const { index, dispatch, openFile, openMember, workspace } = useWorkspace()
  const [opening, setOpening] = useState(false)
  useEffect(() => assignments.see(workspace.id, task.id), [workspace.id, task.id])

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
          <div className="task-head-actions">
            <div className="segmented task-statuses">
              {NEXT.map((status) => (
                <Button
                  key={status}
                  size="sm"
                  className={task.status === status ? 'on' : undefined}
                  onClick={() => dispatch({ type: 'set-status', taskId: task.id, status })}
                >
                  <StatusBadge status={status} />
                </Button>
              ))}
            </div>
            <WorkOnThis key={task.id} task={task} />
          </div>
          <div className="pills">
            <input
              key={task.branch ?? ''}
              className="pill-chip"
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
            <PriorityPill priority={task.priority} onChange={(priority) => dispatch({ type: 'set-priority', taskId: task.id, priority })} />
            <DuePill task={task} onChange={(dueDate) => dispatch({ type: 'set-due', taskId: task.id, dueDate })} />
          </div>
          <TaskLabels task={task} />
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
        <h2 className="section-head">What’s going on</h2>
        <textarea
          key={task.description}
          className="task-description"
          aria-label="Description"
          placeholder="Add a description"
          defaultValue={task.description}
          ref={(node) => {
            if (!node) return
            node.style.height = 'auto'
            node.style.height = `${node.scrollHeight}px`
          }}
          onInput={(event) => {
            event.currentTarget.style.height = 'auto'
            event.currentTarget.style.height = `${event.currentTarget.scrollHeight}px`
          }}
          onBlur={(e) => {
            if (e.target.value !== task.description) {
              dispatch({ type: 'update-task', taskId: task.id, patch: { description: e.target.value } })
            }
          }}
        />
      </section>

      <PrCard task={task} onOpenPr={() => setOpening(true)} />

      <section className="block">
        <h2 className="section-head">Participants</h2>
        <div className="people">
          {task.participantIds.map((id) => {
            const member = index.membersById.get(id)
            if (!member) return null
            return (
              <span key={id} className="assignee">
                <MemberChip member={member} onClick={() => openMember(member.id)} />
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  type="button"
                  aria-label={`Unassign ${member.name}`}
                  onClick={() => dispatch({ type: 'unassign', taskId: task.id, memberId: id })}
                  icon="×"
                />
              </span>
            )
          })}
          <Button size="sm" type="button" onClick={() => dispatch({ type: 'set-prompt', prompt: 'assign-person' })}>
            Assign person
          </Button>
          <Button size="sm" type="button" onClick={() => dispatch({ type: 'set-prompt', prompt: 'assign-agent' })}>
            Assign agent
          </Button>
        </div>
      </section>

      <section className="block">
        <h2 className="section-head">Checklist</h2>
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
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                type="button"
                aria-label={`Move up: ${item.text}`}
                disabled={index === 0}
                onClick={() => dispatch({ type: 'move-checklist-item', taskId: task.id, itemId: item.id, toIndex: index - 1 })}
                icon="↑"
              />
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                type="button"
                aria-label={`Move down: ${item.text}`}
                disabled={index === task.checklist.length - 1}
                onClick={() => dispatch({ type: 'move-checklist-item', taskId: task.id, itemId: item.id, toIndex: index + 1 })}
                icon="↓"
              />
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                type="button"
                aria-label={`Remove: ${item.text}`}
                onClick={() => dispatch({ type: 'remove-checklist-item', itemId: item.id })}
                icon="×"
              />
            </li>
          ))}
        </ul>
        <label className="checklist-add">
          <span aria-hidden>{icons.plus}</span>
          <input
            aria-label="Add checklist item"
            placeholder="Add item"
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              dispatch({ type: 'add-checklist-item', taskId: task.id, text: e.currentTarget.value })
              e.currentTarget.value = ''
            }}
          />
        </label>
      </section>

      <section className="block">
        <h2 className="section-head">Files</h2>
        {task.files.length === 0 && <div className="empty">No files linked yet.</div>}
        {task.files.map((path) => (
          <button key={path} className="file-meta-row" type="button" onClick={() => openFile(path)}>
            <b>{path}</b>
            <span className="mute">open</span>
          </button>
        ))}
      </section>

      <section className="block">
        <h2 className="section-head">Changes</h2>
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
        <h2 className="section-head">Tests</h2>
        {task.tests.length === 0 && <div className="empty">No tests recorded.</div>}
        {task.tests.map((test) => (
          <div className="test-row" key={test.name}>
            <span>{test.name}</span>
            <TestMark status={test.status} />
          </div>
        ))}
      </section>

      <TaskThread task={task} />

      <section className="block">
        <h2 className="section-head">Activity</h2>
        {task.activity.map((event) => (
          <div className="file-meta-row" key={event.id}>
            <span>
              <b>{index.membersById.get(event.actorId)?.name ?? event.actorId}</b>{' '}
              <span className="mute">{event.text}</span>
            </span>
          </div>
        ))}
      </section>

      {opening && task.branch && <OpenPrDialog task={task} onClose={() => setOpening(false)} />}
    </div>
  )
}


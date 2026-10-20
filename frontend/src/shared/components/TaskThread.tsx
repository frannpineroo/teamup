import { useEffect, useState } from 'react'
import { taskThreadId } from '../../store/selectors'
import { displayName } from '../../lib/names'
import { useWorkspace } from '../../store/workspace'
import type { Task } from '../../types'
import { Button } from './Button'

const time = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** The task's own conversation: comments, review decisions and line comments. */
export function TaskThread({ task }: { task: Task }) {
  const { index, dispatch, openPr, workspaceRole, taskUnread } = useWorkspace()
  useEffect(() => {
    if (taskUnread[task.id]?.count > 0) dispatch({ type: 'mark-read', threadIds: [taskThreadId(task.id)] })
  }, [task.id, task.conversation, taskUnread, dispatch])
  const [body, setBody] = useState('')
  const send = () => {
    if (!body.trim()) return
    dispatch({ type: 'send-task-message', taskId: task.id, body })
    setBody('')
  }
  return (
    <section className="block task-thread" aria-label="Conversation">
      <h2>Conversation</h2>
      {task.conversation.length === 0 && <div className="empty">No messages yet.</div>}
      {task.conversation.map((m) => {
        const author = index.membersById.get(m.authorId)
        return (
          <div key={m.id} className="thread-msg">
            <div className="mute">
              <b>{author ? displayName(author) : m.authorId}</b> · {time(m.at)}
              {m.anchor && task.pr && (
                <button type="button" className="anchor-link" onClick={() => openPr(task.pr!.number, m.anchor)}>
                  {m.anchor.filePath}:{m.anchor.line}
                </button>
              )}
            </div>
            <p>{m.body}</p>
          </div>
        )
      })}
      {workspaceRole !== 'guest' && (
        <div className="thread-composer">
          <textarea
            aria-label="Message"
            placeholder="Message"
            rows={2}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                send()
              }
            }}
          />
          <Button size="sm" disabled={!body.trim()} onClick={send}>
            Send
          </Button>
        </div>
      )}
    </section>
  )
}

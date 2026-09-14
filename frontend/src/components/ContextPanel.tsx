import { useEffect, useRef } from 'react'
import { displayName, memberCaption, relativeTime } from '../lib/names'
import { focusTitle, messagesFor, useWorkspace } from '../store/workspace'

export function ContextPanel() {
  const store = useWorkspace()
  const { focus, workspace, askDraft, dispatch, send, ask, composerFocus, openFile, openTask, openMember } =
    store
  const messages = messagesFor(store)
  const title = focusTitle(store)
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (composerFocus > 0) ref.current?.focus()
  }, [composerFocus])

  const contextLine =
    focus.type === 'task'
      ? 'Conversation on this task'
      : focus.type === 'file'
        ? 'Ask with this file in context'
        : focus.type === 'member'
          ? 'Talk in their current work'
          : focus.type === 'pr'
            ? 'Conversation around this pull request'
            : 'Conversation on this project'

  const file = focus.type === 'file' ? workspace.fileContents[focus.path] : undefined
  const member = focus.type === 'member' ? workspace.members.find((m) => m.id === focus.id) : undefined

  return (
    <aside className="panel">
      <div className="panel-head">
        <h1>{title}</h1>
        <p>{contextLine}</p>
      </div>

      {file && (
        <div className="side-block" style={{ borderTop: 0 }}>
          {file.usedByTaskIds.map((id) => {
            const task = workspace.tasks.find((t) => t.id === id)
            if (!task) return null
            return (
              <button key={id} className="side-link" type="button" onClick={() => openTask(id)}>
                <span>
                  Used by <b>{task.title}</b>
                </span>
              </button>
            )
          })}
          {file.modifierId && (
            <button className="side-link" type="button" onClick={() => openMember(file.modifierId!)}>
              <span>
                Being modified by{' '}
                <b>{workspace.members.find((m) => m.id === file.modifierId)?.name}</b>
              </span>
            </button>
          )}
          {file.pr && (
            <button className="side-link" type="button" onClick={() => store.openPr(file.pr!)}>
              <b>PR #{file.pr}</b>
            </button>
          )}
        </div>
      )}

      {member && (
        <div className="side-block" style={{ borderTop: 0 }}>
          <p className="lead" style={{ margin: '0 0 8px' }}>
            {memberCaption(member)}
          </p>
          <button
            className="side-link"
            type="button"
            onClick={() => member.currentTaskId && openTask(member.currentTaskId)}
          >
            <span>
              Working on <b>{workspace.tasks.find((t) => t.id === member.currentTaskId)?.title ?? '—'}</b>
            </span>
          </button>
          {member.files?.map((path) => (
            <button key={path} className="side-link" type="button" onClick={() => openFile(path)}>
              <b>{path.split('/').pop()}</b>
            </button>
          ))}
        </div>
      )}

      <div className="thread">
        {messages.length === 0 && <div className="empty">Nothing here yet. Start from this context.</div>}
        {messages.map((msg) => {
          const author = workspace.members.find((m) => m.id === msg.authorId)
          return (
            <article className="msg" key={msg.id}>
              <b>{author ? displayName(author) : msg.authorId}</b>
              <time>{relativeTime(msg.at)}</time>
              <p>{msg.body}</p>
            </article>
          )
        })}
      </div>

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          const text = askDraft.trim()
          if (!text) return
          if (store.prompt === 'ask-agent' || text.startsWith('/ask')) {
            ask(text.replace(/^\/ask\s*/, ''))
          } else {
            send(text)
          }
        }}
      >
        <textarea
          ref={ref}
          value={askDraft}
          placeholder={
            focus.type === 'file'
              ? 'Ask about this file…'
              : focus.type === 'task'
                ? 'Reply…'
                : 'Reply in this context…'
          }
          onChange={(e) => dispatch({ type: 'set-ask', text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
        />
        <div className="composer-row">
          <button
            className="btn"
            type="button"
            onClick={() => {
              const text = askDraft.trim()
              if (text) ask(text)
              else dispatch({ type: 'set-prompt', prompt: 'ask-agent' })
            }}
          >
            Ask agent
          </button>
          <button className="btn primary" type="submit">
            Send
          </button>
        </div>
      </form>
    </aside>
  )
}

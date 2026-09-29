import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { displayName, relativeTime } from '../lib/names'
import { useChatDraft, useComposerFocus } from '../store/composer'
import { useDomain, useUi } from '../store/workspace'
import { Avatar } from '../components/ui'
import { VirtualList } from '../components/VirtualList'
import type { Member, Message } from '../types'

const MESSAGE_ESTIMATE = 72

export type ConversationProps = {
  /** Threads whose messages are shown (a 1:1 may span two threads). */
  threadIds: string[]
  messages: Message[]
  /** Composer draft key: the teammate id for a 1:1, the thread id for a channel. */
  draftKey: string
  /** Accessible name and placeholder of the composer, e.g. "Message General". */
  label: string
  emptyText: string
  send: (body: string) => void
}

/** A conversation (1:1, General or a group): its messages and a composer. */
export function Conversation({ threadIds, messages, draftKey, label, emptyText, send }: ConversationProps) {
  const { index, currentUserId } = useDomain()
  const { dispatch } = useUi()
  // Mark as read when the conversation opens or a message arrives, but only while the window
  // has focus; otherwise when it gets focus back.
  const lastId = messages.at(-1)?.id
  const idsKey = threadIds.join('|')
  useEffect(() => {
    const mark = () => {
      if (threadIds.length && document.hasFocus()) dispatch({ type: 'mark-read', threadIds })
    }
    mark()
    window.addEventListener('focus', mark)
    return () => window.removeEventListener('focus', mark)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, lastId, dispatch])
  const key = useCallback((i: number) => messages[i].id, [messages])
  const estimate = useCallback(() => MESSAGE_ESTIMATE, [])
  const render = useCallback(
    (i: number) => (
      <ChatMessage
        message={messages[i]}
        author={index.membersById.get(messages[i].authorId)}
        mine={messages[i].authorId === currentUserId}
      />
    ),
    [messages, index, currentUserId],
  )
  return (
    <section className="direct-chat">
      <h2>Messages</h2>
      <div className="direct-thread">
        {messages.length === 0 && <div className="empty">{emptyText}</div>}
        <VirtualList count={messages.length} getKey={key} estimateSize={estimate} renderRow={render} />
      </div>
      <Composer draftKey={draftKey} label={label} send={send} />
    </section>
  )
}

function ChatMessage({ message, author, mine }: { message: Message; author?: Member; mine: boolean }) {
  const { dispatch } = useUi()
  const [editing, setEditing] = useState(false)
  const [body, setBody] = useState(message.body)

  return (
    <article className={`chat-msg${mine ? ' mine' : ''}`}>
      {author && <Avatar member={author} />}
      <div>
        <b>{author ? displayName(author) : message.authorId}</b>
        <time>{relativeTime(message.at)}</time>
        {editing ? (
          <form
            className="chat-edit"
            onSubmit={(e) => {
              e.preventDefault()
              if (!body.trim()) return
              dispatch({ type: 'edit-message', messageId: message.id, body })
              setEditing(false)
            }}
          >
            <textarea autoFocus aria-label="Edit message" value={body} onChange={(e) => setBody(e.target.value)} />
            <div className="composer-row">
              <button className="btn" type="button" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button className="btn primary" type="submit">
                Save
              </button>
            </div>
          </form>
        ) : (
          <p>{message.body}</p>
        )}
        {mine && !editing && (
          <button
            className="chat-edit-btn"
            type="button"
            onClick={() => {
              setBody(message.body)
              setEditing(true)
            }}
          >
            Edit
          </button>
        )}
      </div>
    </article>
  )
}

/** Memoized with primitive props and reading only `useUi()` + its own draft, so presence
 * ticks and other drafts never re-render it (7.7/7.8 composer isolation). */
export const composerRenderCount = { current: 0 }

const Composer = memo(function Composer({
  draftKey,
  label,
  send,
}: {
  draftKey: string
  label: string
  send: (body: string) => void
}) {
  composerRenderCount.current += 1
  const draft = useChatDraft(draftKey)
  const composerFocus = useComposerFocus()
  const { dispatch } = useUi()
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (composerFocus > 0) ref.current?.focus()
  }, [composerFocus])

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault()
        if (draft.trim()) send(draft)
      }}
    >
      <textarea
        ref={ref}
        value={draft}
        aria-label={label}
        placeholder={label}
        onChange={(e) => dispatch({ type: 'set-chat-draft', sessionId: draftKey, text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }}
      />
      <div className="composer-row">
        <span />
        <button className="btn primary" type="submit">
          Send
        </button>
      </div>
    </form>
  )
})

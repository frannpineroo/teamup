import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { mentionQuery, mentionToken, parseMentions } from '../lib/mentions'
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
  /** People offered by `@` (never the viewer, never agents); `null` turns `@` off (1:1). */
  mentionCandidates: Member[] | null
}

/** A conversation (1:1, General or a group): its messages and a composer. */
export function Conversation({ threadIds, messages, draftKey, label, emptyText, send, mentionCandidates }: ConversationProps) {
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
      <Composer draftKey={draftKey} label={label} send={send} mentionCandidates={mentionCandidates} />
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
          <p>
            <MessageBody body={message.body} />
          </p>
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

/** A message body with mentions drawn as `@Name` (current name by id; the stored name, plain,
 * for someone no longer in the workspace). */
function MessageBody({ body }: { body: string }) {
  const { index, currentUserId } = useDomain()
  return (
    <>
      {parseMentions(body).map((s, i) => {
        if (s.kind === 'text') return <span key={i}>{s.text}</span>
        const person = index.membersById.get(s.userId)
        if (!person || person.kind !== 'human') return <span key={i}>@{s.name}</span>
        return (
          <span key={i} className={`mention${s.userId === currentUserId ? ' me' : ''}`}>
            @{displayName(person)}
          </span>
        )
      })}
    </>
  )
}

const Composer = memo(function Composer({
  draftKey,
  label,
  send,
  mentionCandidates,
}: {
  draftKey: string
  label: string
  send: (body: string) => void
  mentionCandidates: Member[] | null
}) {
  composerRenderCount.current += 1
  const draft = useChatDraft(draftKey)
  const composerFocus = useComposerFocus()
  const { dispatch } = useUi()
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (composerFocus > 0) ref.current?.focus()
  }, [composerFocus])

  const [picker, setPicker] = useState<{ start: number; query: string } | null>(null)
  const [cursor, setCursor] = useState(0)
  const options = useMemo(() => {
    if (!picker || !mentionCandidates) return []
    const q = picker.query.toLowerCase()
    return mentionCandidates.filter((m) => displayName(m).toLowerCase().includes(q)).slice(0, 8)
  }, [picker, mentionCandidates])

  const pick = (m: Member) => {
    if (!picker) return
    const end = picker.start + 1 + picker.query.length
    const next = `${draft.slice(0, picker.start)}${mentionToken(displayName(m), m.id)} ${draft.slice(end)}`
    dispatch({ type: 'set-chat-draft', sessionId: draftKey, text: next })
    setPicker(null)
  }

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault()
        if (draft.trim()) send(draft)
      }}
    >
      {options.length > 0 && (
        <div className="mention-list" role="listbox" aria-label="Mention someone">
          {options.map((m, i) => (
            <button
              key={m.id}
              type="button"
              role="option"
              aria-selected={i === cursor}
              className={i === cursor ? 'on' : ''}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(m)
              }}
            >
              {displayName(m)}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={ref}
        value={draft}
        aria-label={label}
        placeholder={label}
        onChange={(e) => {
          dispatch({ type: 'set-chat-draft', sessionId: draftKey, text: e.target.value })
          setPicker(mentionCandidates ? mentionQuery(e.target.value, e.target.selectionStart ?? e.target.value.length) : null)
          setCursor(0)
        }}
        onKeyDown={(e) => {
          if (options.length > 0) {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setCursor((c) => Math.min(options.length - 1, c + 1))
              return
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setCursor((c) => Math.max(0, c - 1))
              return
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault()
              pick(options[Math.min(cursor, options.length - 1)])
              return
            }
          }
          if (picker && e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setPicker(null)
            return
          }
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

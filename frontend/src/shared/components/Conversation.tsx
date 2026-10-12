import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { startsGroup } from '../../lib/chatGroups'
import { mentionQuery, mentionToken, parseMentions } from '../../lib/mentions'
import { displayName, relativeTime } from '../../lib/names'
import { useChatDraft, useComposerFocus } from '../../store/composer'
import { typingText, useTyping } from '../../store/typing'
import { useDomain, useUi } from '../../store/workspace'
import { Avatar } from './ui'
import { VirtualList } from './VirtualList'
import type { Member, Message } from '../../types'
import { Button } from './Button'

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

  // Follow new messages while the reader is at the bottom; otherwise offer a jump.
  const listRef = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState(false)
  const atBottomRef = useRef(true)
  const scroller = () => listRef.current?.closest<HTMLElement>('[data-scroll-root]') ?? null
  useEffect(() => {
    const el = scroller()
    if (!el) return
    const onScroll = () => {
      atBottomRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 48
      if (atBottomRef.current) setPending(false)
    }
    onScroll()
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => {
    const el = scroller()
    if (el) el.scrollTop = el.scrollHeight
    atBottomRef.current = true
    setPending(false)
  }, [idsKey])
  const count = messages.length
  const prevCount = useRef(count)
  useEffect(() => {
    const grew = count > prevCount.current
    prevCount.current = count
    const el = scroller()
    if (!el || !grew) return
    if (atBottomRef.current) el.scrollTop = el.scrollHeight
    else setPending(true)
  }, [count])
  const jump = () => {
    const el = scroller()
    if (el) el.scrollTop = el.scrollHeight
    setPending(false)
  }
  const key = useCallback((i: number) => messages[i].id, [messages])
  const estimate = useCallback(() => MESSAGE_ESTIMATE, [])
  const render = useCallback(
    (i: number) => (
      <ChatMessage
        message={messages[i]}
        author={index.membersById.get(messages[i].authorId)}
        mine={messages[i].authorId === currentUserId}
        first={startsGroup(messages[i - 1], messages[i])}
      />
    ),
    [messages, index, currentUserId],
  )
  return (
    <section className="direct-chat">
      <div className="direct-thread" ref={listRef}>
        {messages.length === 0 && <div className="empty">{emptyText}</div>}
        <VirtualList count={messages.length} getKey={key} estimateSize={estimate} renderRow={render} />
      </div>
      {/* One sticky footer, so the jump button floats above the composer, not under it. */}
      <div className="chat-foot">
        {pending && (
          <Button className="new-messages" type="button" onClick={jump}>
            New messages ↓
          </Button>
        )}
        <TypingLine threadIds={threadIds} />
        <Composer
          draftKey={draftKey}
          label={label}
          send={send}
          mentionCandidates={mentionCandidates}
          typingThreadId={threadIds[0]}
        />
      </div>
    </section>
  )
}

/** One message; `first` opens a group and shows avatar, name and time, the rest of the group
 * shows only the body. */
function ChatMessage({ message, author, mine, first }: { message: Message; author?: Member; mine: boolean; first: boolean }) {
  const { dispatch } = useUi()
  const [editing, setEditing] = useState(false)
  const [body, setBody] = useState(message.body)

  return (
    <article className={`chat-msg${mine ? ' mine' : ''}${first ? '' : ' cont'}`}>
      {first && author ? <Avatar member={author} /> : <span aria-hidden />}
      <div>
        {first && (
          <>
            <b>{author ? displayName(author) : message.authorId}</b>
            <time>{relativeTime(message.at)}</time>
          </>
        )}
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
              <Button type="button" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button variant="primary" type="submit">
                Save
              </Button>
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

/** "Ana is typing…" for the open conversation. Always takes its height so the composer
 * does not jump. */
function TypingLine({ threadIds }: { threadIds: string[] }) {
  const { index, currentUserId } = useDomain()
  const names = useTyping(threadIds)
    .filter((id) => id !== currentUserId)
    .map((id) => index.membersById.get(id))
    .filter((m): m is Member => Boolean(m && m.kind === 'human'))
    .map((m) => displayName(m))
  return (
    <div className="typing-line" aria-live="polite">
      {typingText(names)}
    </div>
  )
}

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
  typingThreadId,
}: {
  draftKey: string
  label: string
  send: (body: string) => void
  mentionCandidates: Member[] | null
  /** Thread to announce typing in; undefined for a 1:1 that has no thread yet. */
  typingThreadId: string | undefined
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
          if (typingThreadId && e.target.value) dispatch({ type: 'typing', threadId: typingThreadId })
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
        <Button variant="primary" type="submit">
          Send
        </Button>
      </div>
    </form>
  )
})

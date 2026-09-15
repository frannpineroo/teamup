import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { Avatar } from '../components/ui'
import { walkFiles } from '../lib/files'
import { displayName, relativeTime } from '../lib/names'
import { useChatDraft, useComposerFocus } from '../store/composer'
import { CHAT_BRANCHES, CHAT_MCPS, CHAT_MODELS, useDomain, useUi } from '../store/workspace'
import type { ChatSession } from '../types'

type Menu = 'model' | 'branch' | 'context' | 'add' | null

/** Nested-tree probe for corte 7.7 presence isolation (see workspace.test.tsx). */
export const chatComposerRenderCount = { current: 0 }

// 7.7: `Chat` only reads `useUi()` (pane ids). It creates `<ChatComposer sessionId>`
// elements and slots them into `ChatFrames` / `ChatPane`, which may `useDomain()`.
// Presence rebuilds DomainContext and re-renders those inner frames, but does not
// re-render `Chat`, so the composer element identities stay stable and React bails
// out of the composer child (no `React.memo` -- that is corte 7.8).
export function Chat() {
  const { splitChatIds } = useUi()
  return (
    <ChatFrames>
      {splitChatIds.map((id) => (
        <ChatComposer key={id} sessionId={id} />
      ))}
    </ChatFrames>
  )
}

function ChatFrames({ children }: { children: ReactNode }) {
  const { chats } = useDomain()
  const { splitChatIds, activeChatId } = useUi()
  const composers = new Map<string, ReactNode>()
  Children.forEach(children, (child) => {
    if (isValidElement<{ sessionId: string }>(child) && child.props.sessionId) {
      composers.set(child.props.sessionId, child)
    }
  })
  const panes = splitChatIds
    .map((id) => chats.find((c) => c.id === id))
    .filter((c): c is ChatSession => Boolean(c))

  return (
    <div className="chat-split" style={{ gridTemplateColumns: `repeat(${Math.max(1, panes.length)}, 1fr)` }}>
      {panes.map((session) => (
        <ChatPane key={session.id} session={session} active={session.id === activeChatId}>
          {composers.get(session.id)}
        </ChatPane>
      ))}
    </div>
  )
}

function ChatPane({
  session,
  active,
  children,
}: {
  session: ChatSession
  active: boolean
  children: ReactNode
}) {
  const { workspace, dispatch, currentUser } = useDomain()
  const agent = workspace.members.find((m) => m.id === session.agentId)
  const empty = session.messages.length === 0
  const endRef = useRef<HTMLDivElement>(null)
  const files = walkFiles(workspace.files)
  const [menu, setMenu] = useState<Menu>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [session.messages.length])

  const used = Math.min(92, 18 + session.files.length * 10 + session.messages.length * 6 + session.mcps.length * 8)

  return (
    <section className={`chat-pane${empty ? ' is-empty' : ''}${active ? ' is-active' : ''}`}>
      <div className="chat-thread">
        {session.messages.map((msg) => {
          const author = workspace.members.find((m) => m.id === msg.authorId)
          const mine = msg.authorId === currentUser.id
          return (
            <article className={`chat-msg${mine ? ' mine' : ''}`} key={msg.id}>
              {author && <Avatar member={author} />}
              <div>
                <b>{author ? displayName(author) : msg.authorId}</b>
                <time>{relativeTime(msg.at)}</time>
                <p>{msg.body}</p>
              </div>
            </article>
          )
        })}
        <div ref={endRef} />
      </div>

      <div className="chat-composer">
        <p className="chat-label">{agent ? displayName(agent) : 'Agent'}</p>
        {children}
        <div className="chat-bar">
          <div className="chat-tools">
            <Tool
              open={menu === 'model'}
              onToggle={() => setMenu(menu === 'model' ? null : 'model')}
              label={session.model}
            >
              {CHAT_MODELS.map((model) => (
                <button
                  key={model}
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'set-chat-model', sessionId: session.id, model })
                    setMenu(null)
                  }}
                >
                  {model}
                </button>
              ))}
            </Tool>
            <Tool
              open={menu === 'branch'}
              onToggle={() => setMenu(menu === 'branch' ? null : 'branch')}
              label={session.branch}
            >
              {CHAT_BRANCHES.map((branch) => (
                <button
                  key={branch}
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'set-chat-branch', sessionId: session.id, branch })
                    setMenu(null)
                  }}
                >
                  {branch}
                </button>
              ))}
            </Tool>
            <Tool
              open={menu === 'context'}
              onToggle={() => setMenu(menu === 'context' ? null : 'context')}
              label={<ContextWheel used={used} />}
            >
              <div className="group-label">Context {used}%</div>
              <button type="button" onClick={() => setMenu(null)}>
                {workspace.name}
              </button>
              {session.files.map((path) => (
                <button
                  key={path}
                  type="button"
                  onClick={() => dispatch({ type: 'detach-chat', sessionId: session.id, kind: 'file', value: path })}
                >
                  {path.split('/').pop()}
                </button>
              ))}
              {session.mcps.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => dispatch({ type: 'detach-chat', sessionId: session.id, kind: 'mcp', value: name })}
                >
                  {name}
                </button>
              ))}
              {session.files.length === 0 && session.mcps.length === 0 && (
                <div className="empty">Project only. Use + to add files or MCPs.</div>
              )}
            </Tool>
            <span className="git-mark" title="Git">
              <GitIcon />
              {session.branch}
            </span>
            <Tool
              open={menu === 'add'}
              onToggle={() => setMenu(menu === 'add' ? null : 'add')}
              label="+"
              compact
            >
              <div className="group-label">Files</div>
              {files.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'attach-chat', sessionId: session.id, kind: 'file', value: file.path })
                    setMenu(null)
                  }}
                >
                  {file.name}
                </button>
              ))}
              <div className="group-label">MCPs</div>
              {CHAT_MCPS.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'attach-chat', sessionId: session.id, kind: 'mcp', value: name })
                    setMenu(null)
                  }}
                >
                  {name}
                </button>
              ))}
            </Tool>
          </div>
          <button className="btn primary" type="submit" form={`chat-composer-${session.id}`}>
            Send
          </button>
        </div>
      </div>
    </section>
  )
}

/** Textarea + submit only: reads this pane's draft via `useChatDraft(sessionId)` and
 * `useComposerFocus()`. Gets `dispatch` from `useUi()` (stable across presence). Never
 * calls `useDomain()`, so a DomainContext rebuild cannot re-invoke this function when
 * its element identity is held stable by `Chat`'s slot. */
function ChatComposer({ sessionId }: { sessionId: string }) {
  chatComposerRenderCount.current += 1
  const draft = useChatDraft(sessionId)
  const composerFocus = useComposerFocus()
  const { activeChatId, dispatch } = useUi()
  const ref = useRef<HTMLTextAreaElement>(null)
  const active = sessionId === (activeChatId ?? '')

  useEffect(() => {
    if (active) ref.current?.focus()
  }, [active, composerFocus, sessionId])

  return (
    <form
      id={`chat-composer-${sessionId}`}
      onSubmit={(e) => {
        e.preventDefault()
        const text = draft.trim()
        if (!text) return
        dispatch({ type: 'ask-agent', body: text, sessionId })
      }}
    >
      <textarea
        ref={ref}
        value={draft}
        placeholder="Ask about this project…"
        onFocus={() => dispatch({ type: 'select-chat-tab', id: sessionId })}
        onChange={(e) => dispatch({ type: 'set-chat-draft', sessionId, text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }}
      />
    </form>
  )
}

function Tool({
  open,
  onToggle,
  label,
  children,
  compact,
}: {
  open: boolean
  onToggle: () => void
  label: ReactNode
  children: ReactNode
  compact?: boolean
}) {
  return (
    <div className="chat-tool">
      <button className={`tool-btn${compact ? ' compact' : ''}${open ? ' on' : ''}`} type="button" onClick={onToggle}>
        {label}
      </button>
      {open && <div className="tool-menu">{children}</div>}
    </div>
  )
}

function ContextWheel({ used }: { used: number }) {
  const r = 6
  const c = 2 * Math.PI * r
  const dash = (used / 100) * c
  return (
    <svg className="wheel" viewBox="0 0 16 16" aria-label={`Context ${used}%`}>
      <circle cx="8" cy="8" r={r} />
      <circle cx="8" cy="8" r={r} className="used" strokeDasharray={`${dash} ${c}`} />
    </svg>
  )
}

function GitIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12">
      <path d="M4 12V8.5L8 4.5 12 8.5V12" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="4" cy="12" r="1.3" fill="currentColor" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" />
      <circle cx="8" cy="4.4" r="1.3" fill="currentColor" />
    </svg>
  )
}

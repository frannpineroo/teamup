import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Avatar } from '../components/ui'
import { walkFiles } from '../data/workspace'
import { displayName, relativeTime } from '../lib/names'
import { CHAT_BRANCHES, CHAT_MCPS, CHAT_MODELS, useWorkspace } from '../store/workspace'
import type { ChatSession } from '../types'

type Menu = 'model' | 'branch' | 'context' | 'add' | null

export function Chat() {
  const { chats, splitChatIds, activeChatId } = useWorkspace()
  const panes = splitChatIds
    .map((id) => chats.find((c) => c.id === id))
    .filter((c): c is ChatSession => Boolean(c))

  return (
    <div className="chat-split" style={{ gridTemplateColumns: `repeat(${Math.max(1, panes.length)}, 1fr)` }}>
      {panes.map((session) => (
        <ChatPane key={session.id} session={session} active={session.id === activeChatId} />
      ))}
    </div>
  )
}

function ChatPane({ session, active }: { session: ChatSession; active: boolean }) {
  const { workspace, dispatch, composerFocus, currentUser } = useWorkspace()
  const agent = workspace.members.find((m) => m.id === session.agentId)
  const empty = session.messages.length === 0
  const ref = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<Menu>(null)
  const files = walkFiles(workspace.files)

  useEffect(() => {
    if (active) ref.current?.focus()
  }, [active, composerFocus, session.id])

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

      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault()
          const text = session.draft.trim()
          if (!text) return
          dispatch({ type: 'ask-agent', body: text, agentId: session.agentId, sessionId: session.id })
        }}
      >
        <p className="chat-label">{agent ? displayName(agent) : 'Agent'}</p>
        <textarea
          ref={ref}
          value={session.draft}
          placeholder="Ask about this project…"
          onFocus={() => dispatch({ type: 'select-chat-tab', id: session.id })}
          onChange={(e) => dispatch({ type: 'set-chat-draft', sessionId: session.id, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
        />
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
          <button className="btn primary" type="submit">
            Send
          </button>
        </div>
      </form>
    </section>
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

import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { walkFiles } from '../data/workspace'
import { displayName } from '../lib/names'
import { useWorkspace } from '../store/workspace'

type Command = {
  id: string
  label: string
  hint?: string
  run: () => void
  group: string
}

export function Overlays() {
  const store = useWorkspace()
  const {
    paletteOpen,
    prompt,
    dispatch,
    workspace,
    taskId,
    openTask,
    openFile,
    openMember,
    openPr,
    openView,
    toast,
  } = store
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const [title, setTitle] = useState('')

  useEffect(() => {
    if (!paletteOpen) {
      setQuery('')
      setCursor(0)
    }
  }, [paletteOpen])

  const currentTask = workspace.tasks.find((t) => t.id === taskId) ?? workspace.tasks[0]
  const people = workspace.members.filter((m) => m.kind === 'human')
  const agents = workspace.members.filter((m) => m.kind === 'agent')
  const files = walkFiles(workspace.files)

  const commands = useMemo<Command[]>(() => {
    const q = query.trim().toLowerCase()
    const base: Command[] = [
      {
        id: 'create-task',
        label: 'Create task',
        group: 'Actions',
        run: () => dispatch({ type: 'set-prompt', prompt: 'create-task' }),
      },
      {
        id: 'assign-person',
        label: 'Assign person',
        hint: currentTask?.title,
        group: 'Actions',
        run: () => dispatch({ type: 'set-prompt', prompt: 'assign-person' }),
      },
      {
        id: 'assign-agent',
        label: 'Assign agent',
        hint: currentTask?.title,
        group: 'Actions',
        run: () => dispatch({ type: 'set-prompt', prompt: 'assign-agent' }),
      },
      {
        id: 'start-agent',
        label: 'Start agent',
        group: 'Actions',
        run: () => dispatch({ type: 'set-prompt', prompt: 'start-agent' }),
      },
      {
        id: 'ask',
        label: 'Ask AI',
        hint: 'full chat',
        group: 'Actions',
        run: () => {
          openView('chat')
          dispatch({ type: 'focus-composer' })
        },
      },
      {
        id: 'new-chat',
        label: 'New Chat',
        group: 'Actions',
        run: () => dispatch({ type: 'new-chat-tab' }),
      },
      {
        id: 'message',
        label: 'Message teammate',
        group: 'Actions',
        run: () => dispatch({ type: 'set-prompt', prompt: 'message' }),
      },
      {
        id: 'open-pr',
        label: 'Open PR',
        group: 'Actions',
        run: () => openPr(248),
      },
      {
        id: 'activity',
        label: 'View activity',
        group: 'Actions',
        run: () => openView('activity'),
      },
      {
        id: 'switch',
        label: 'Switch project',
        group: 'Actions',
        run: () => dispatch({ type: 'set-prompt', prompt: 'switch-project' }),
      },
    ]

    const fileCmds: Command[] = files.map((file) => ({
      id: `file-${file.path}`,
      label: file.name,
      hint: file.path,
      group: 'Files',
      run: () => openFile(file.path),
    }))

    const taskCmds: Command[] = workspace.tasks.map((task) => ({
      id: `task-${task.id}`,
      label: task.title,
      hint: task.status.replace('_', ' '),
      group: 'Tasks',
      run: () => openTask(task.id),
    }))

    const all = [...base, ...fileCmds, ...taskCmds]
    if (!q) return all
    return all.filter((item) => `${item.label} ${item.hint ?? ''}`.toLowerCase().includes(q))
  }, [
    query,
    currentTask?.title,
    files,
    workspace.tasks,
    dispatch,
    openFile,
    openPr,
    openTask,
    openView,
  ])

  useEffect(() => {
    setCursor(0)
  }, [query, prompt])

  const grouped = commands.reduce<Record<string, Command[]>>((acc, cmd) => {
    acc[cmd.group] = acc[cmd.group] ?? []
    acc[cmd.group].push(cmd)
    return acc
  }, {})

  const flat = commands

  const onPaletteKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCursor((c) => Math.min(flat.length - 1, c + 1))
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCursor((c) => Math.max(0, c - 1))
    }
    if (e.key === 'Enter' && flat[cursor]) {
      e.preventDefault()
      flat[cursor].run()
    }
  }

  return (
    <>
      {paletteOpen && (
        <div className="palette-bg" onMouseDown={() => dispatch({ type: 'set-palette', open: false })}>
          <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
            <input
              autoFocus
              placeholder="Search or run a command"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onPaletteKey}
            />
            <div className="palette-list">
              {flat.length === 0 && <div className="empty">No matches</div>}
              {Object.entries(grouped).map(([group, items]) => (
                <div key={group}>
                  <div className="group-label">{group}</div>
                  {items.map((item) => {
                    const index = flat.indexOf(item)
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={index === cursor ? 'on' : ''}
                        onMouseEnter={() => setCursor(index)}
                        onClick={() => item.run()}
                      >
                        <span>{item.label}</span>
                        {item.hint && <span className="mute">{item.hint}</span>}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {prompt === 'create-task' && (
        <Modal onClose={() => dispatch({ type: 'set-prompt', prompt: null })}>
          <form
            className="modal-body"
            onSubmit={(e) => {
              e.preventDefault()
              if (!title.trim()) return
              dispatch({ type: 'create-task', title: title.trim() })
              setTitle('')
            }}
          >
            <input
              autoFocus
              placeholder="Task title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <div className="composer-row">
              <span className="mute">Starts in Backlog</span>
              <button className="btn primary" type="submit">
                Create
              </button>
            </div>
          </form>
        </Modal>
      )}

      {prompt === 'assign-person' && currentTask && (
        <Picker
          title={`Assign person · ${currentTask.title}`}
          items={people.map((m) => ({ id: m.id, label: displayName(m), hint: m.activity }))}
          onPick={(id) => dispatch({ type: 'assign', taskId: currentTask.id, memberId: id })}
          onClose={() => dispatch({ type: 'set-prompt', prompt: null })}
        />
      )}

      {prompt === 'assign-agent' && currentTask && (
        <Picker
          title={`Assign agent · ${currentTask.title}`}
          items={agents.map((m) => ({ id: m.id, label: displayName(m), hint: m.provider }))}
          onPick={(id) => dispatch({ type: 'assign', taskId: currentTask.id, memberId: id })}
          onClose={() => dispatch({ type: 'set-prompt', prompt: null })}
        />
      )}

      {prompt === 'start-agent' && (
        <Picker
          title="Start agent"
          items={agents.map((m) => ({ id: m.id, label: displayName(m), hint: m.state }))}
          onPick={(id) => dispatch({ type: 'start-agent', agentId: id, taskId: currentTask?.id })}
          onClose={() => dispatch({ type: 'set-prompt', prompt: null })}
        />
      )}

      {prompt === 'message' && (
        <Picker
          title="Message teammate"
          items={people
            .filter((m) => m.id !== store.currentUser.id)
            .map((m) => ({ id: m.id, label: displayName(m), hint: m.activity }))}
          onPick={(id) => {
            openMember(id)
            dispatch({ type: 'focus-composer' })
          }}
          onClose={() => dispatch({ type: 'set-prompt', prompt: null })}
        />
      )}

      {prompt === 'switch-project' && (
        <Picker
          title="Switch project"
          items={[
            { id: 'fintech', label: 'Fintech Payments', hint: 'this workspace' },
            { id: 'other', label: 'Commerce API', hint: 'not in this prototype' },
          ]}
          onPick={(id) => {
            if (id === 'fintech') toast('Already in Fintech Payments')
            else toast('Only Fintech Payments is loaded in this prototype')
          }}
          onClose={() => dispatch({ type: 'set-prompt', prompt: null })}
        />
      )}

      {prompt === 'ask-agent' && (
        <Picker
          title="Ask which agent?"
          items={agents.map((m) => ({ id: m.id, label: displayName(m), hint: m.activity }))}
          onPick={(id) => {
            openMember(id)
            dispatch({ type: 'focus-composer' })
          }}
          onClose={() => dispatch({ type: 'set-prompt', prompt: null })}
        />
      )}

      <div className="toasts">
        {store.toasts.map((t) => (
          <div className="toast" key={t.id}>
            {t.text}
          </div>
        ))}
      </div>
    </>
  )
}

function Modal({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}

function Picker({
  title,
  items,
  onPick,
  onClose,
}: {
  title: string
  items: { id: string; label: string; hint?: string }[]
  onPick: (id: string) => void
  onClose: () => void
}) {
  return (
    <Modal onClose={onClose}>
      <div className="panel-head">
        <h1>{title}</h1>
      </div>
      <div className="palette-list">
        {items.map((item) => (
          <button key={item.id} className="pick" type="button" onClick={() => onPick(item.id)}>
            <span>{item.label}</span>
            {item.hint && <span className="mute">{item.hint}</span>}
          </button>
        ))}
      </div>
    </Modal>
  )
}

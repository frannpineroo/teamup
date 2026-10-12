import { useState, type ReactNode } from 'react'
import { displayName } from '../../lib/names'
import { useWorkspace } from '../../store/workspace'
import { Dialog } from './Dialog'
import { NewGroupDialog } from './GroupDialogs'
import { Palette } from './Palette'

export function Overlays() {
  const store = useWorkspace()
  const {
    paletteOpen,
    prompt,
    dispatch,
    workspace,
    taskId,
    openMember,
    toast,
  } = store
  const [title, setTitle] = useState('')

  const currentTask = workspace.tasks.find((t) => t.id === taskId) ?? workspace.tasks[0]
  const people = workspace.members.filter((m) => m.kind === 'human')
  const agents = workspace.members.filter((m) => m.kind === 'agent')

  return (
    <>
      {paletteOpen && <Palette />}

      {prompt === 'new-group' && <NewGroupDialog onClose={() => dispatch({ type: 'set-prompt', prompt: null })} />}

      {prompt === 'create-task' && (
        <Modal label="Create task" onClose={() => dispatch({ type: 'set-prompt', prompt: null })}>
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
              aria-label="Task title"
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
          items={[{ id: workspace.id, label: workspace.name, hint: 'this project' }]}
          onPick={() => toast(`Already in ${workspace.name}`)}
          onClose={() => dispatch({ type: 'set-prompt', prompt: null })}
        />
      )}

      <div className="toasts" role="status" aria-live="polite">
        {store.toasts.map((t) => (
          <div className="toast" key={t.id}>
            {t.text}
          </div>
        ))}
      </div>
    </>
  )
}

function Modal({ label, children, onClose }: { label: string; children: ReactNode; onClose: () => void }) {
  return (
    <Dialog label={label} onClose={onClose}>
      {children}
    </Dialog>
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
    <Modal label={title} onClose={onClose}>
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

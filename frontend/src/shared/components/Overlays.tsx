import type { ReactNode } from 'react'
import { displayName } from '../../lib/names'
import { useWorkspace } from '../../store/workspace'
import { CreateTaskDialog } from './CreateTaskDialog'
import { Dialog } from './Dialog'
import { NewGroupDialog } from './GroupDialogs'
import { Finder } from './Finder'
import { Palette } from './Palette'

export function Overlays() {
  const store = useWorkspace()
  const {
    paletteOpen,
    finderOpen,
    prompt,
    newTaskStatus,
    dispatch,
    workspace,
    taskId,
    openMember,
    openChannel,
    channels,
  } = store

  const currentTask = workspace.tasks.find((t) => t.id === taskId) ?? workspace.tasks[0]
  const people = workspace.members.filter((m) => m.kind === 'human')
  const agents = workspace.members.filter((m) => m.kind === 'agent')

  return (
    <>
      {paletteOpen && <Palette />}
      {finderOpen && <Finder />}

      {prompt === 'new-group' && <NewGroupDialog onClose={() => dispatch({ type: 'set-prompt', prompt: null })} />}

      {prompt === 'create-task' && <CreateTaskDialog initialStatus={newTaskStatus} onClose={() => dispatch({ type: 'set-prompt', prompt: null })} />}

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

      {prompt === 'send-message' && (
        <Picker
          title="Send message"
          items={[
            ...channels.map((c) => ({ id: `channel:${c.id}`, label: c.title, hint: c.kind === 'general' ? 'channel' : 'group' })),
            ...people
              .filter((m) => m.id !== store.currentUser.id)
              .map((m) => ({ id: `member:${m.id}`, label: displayName(m), hint: m.activity })),
          ]}
          onPick={(id) => {
            const [kind, target] = id.split(':')
            if (kind === 'channel') openChannel(target)
            else openMember(target)
            dispatch({ type: 'focus-composer' })
          }}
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

import { useRef, useState } from 'react'
import { groupLayouts, terminal, useTerminal, type TerminalTab } from '../../store/terminal'
import { AgentState } from './AgentState'
import { AgentIcon } from './AgentIcon'
import { tabTitle } from '../../lib/tabTitle'
import { paneIds } from '../../lib/panes'
import { useDomain } from '../../store/workspace'
import { useWorktrees } from '../../store/worktrees'
import { NewTerminalButton } from './NewTerminalButton'
import { TerminalName } from './TerminalName'

export type StartTab = { on: boolean; onSelect(): void }

/** The tab bar above the terminal (Desk and Home). Home passes `start` for a fixed Start tab. */
type TerminalTabsProps = { group: string; worktreeName?: string; taskTitle?(id: string): string | undefined; onClose(tab: TerminalTab): void; start?: StartTab }

/** The project adapter keeps Home independent of WorkspaceProvider. */
export function ProjectTerminalTabs(props: TerminalTabsProps) {
  const { index } = useDomain()
  const worktrees = useWorktrees()
  return <TerminalTabs {...props} worktreeName={worktrees.find((w) => w.path === props.group)?.name} taskTitle={(id) => index.tasksById.get(id)?.title} />
}

export function TerminalTabs({ group, worktreeName, taskTitle, onClose, start }: TerminalTabsProps) {
  const state = useTerminal((s) => s)
  const layouts = groupLayouts(state, group)
  const dragging = useRef<string | null>(null)
  const { activeId, waiting } = state
  const [editing, setEditing] = useState<string | null>(null)
  return (
    <div className="tabs-bar">
      <div className="tabs-list" role="tablist">
        {start && (
          <div className={start.on ? 'tabs-item start on' : 'tabs-item start'}>
            <button type="button" role="tab" aria-selected={start.on} onClick={start.onSelect}>
              Start
            </button>
          </div>
        )}
        {layouts.map((layout, index) => {
          const tab = state.tabs.find((tab) => tab.id === layout.focus)!
          const title = tabTitle(tab, worktreeName, tab.taskId ? taskTitle?.(tab.taskId) : undefined)
          const on = !start?.on && tab.id === activeId
          const marked = paneIds(layout.root).some((id) => waiting.includes(id))
          return (
            <div key={layout.id} className={on ? 'tabs-item on' : 'tabs-item'} draggable
              onDragStart={() => { dragging.current = layout.id }}
              onDragEnd={() => { dragging.current = null }}
              onDragOver={(e) => { if (dragging.current) e.preventDefault() }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragging.current && layouts.some((l) => l.id === dragging.current)) terminal.moveTab(dragging.current, index)
                dragging.current = null
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={on}
                aria-label={marked ? `${title}, waiting` : undefined}
                onClick={() => terminal.select(tab.id)}
                onDoubleClick={() => setEditing(tab.id)}
              >
                {marked && <i className="tab-waiting" aria-hidden />}
                {state.agentStates[tab.id] && <AgentState state={state.agentStates[tab.id]} />}
                <AgentIcon cli={tab.cli} />
                <TerminalName tab={tab} title={title} editing={editing === tab.id} onDone={() => setEditing(null)} />
              </button>
              <button type="button" className="tabs-close" aria-label={`Close ${title}`} onClick={() => onClose(tab)}>
                ×
              </button>
            </div>
          )
        })}
      </div>
      <NewTerminalButton group={group} />
    </div>
  )
}

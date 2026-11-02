import { useState } from 'react'
import { terminal, useTerminal, type TerminalTab } from '../../store/terminal'
import { CliTag } from './CliTag'
import { NewTerminalButton } from './NewTerminalButton'
import { TerminalName } from './TerminalName'

export type StartTab = { on: boolean; onSelect(): void }

/** The tab bar above the terminal (Desk and Home). Home passes `start` for a fixed Start tab. */
export function TerminalTabs({ onClose, start }: { onClose(tab: TerminalTab): void; start?: StartTab }) {
  const tabs = useTerminal((s) => s.tabs)
  const activeId = useTerminal((s) => s.activeId)
  const waiting = useTerminal((s) => s.waiting)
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
        {tabs.map((tab) => {
          const on = !start?.on && tab.id === activeId
          const marked = waiting.includes(tab.id)
          return (
            <div key={tab.id} className={on ? 'tabs-item on' : 'tabs-item'}>
              <button
                type="button"
                role="tab"
                aria-selected={on}
                aria-label={marked ? `${tab.name}, waiting` : undefined}
                onClick={() => terminal.select(tab.id)}
                onDoubleClick={() => setEditing(tab.id)}
              >
                <CliTag cli={tab.cli} />
                <TerminalName tab={tab} editing={editing === tab.id} onDone={() => setEditing(null)} />
                {marked && <i className="tab-waiting" aria-hidden />}
              </button>
              <button type="button" className="tabs-close" aria-label={`Close ${tab.name}`} onClick={() => onClose(tab)}>
                ×
              </button>
            </div>
          )
        })}
      </div>
      <NewTerminalButton />
    </div>
  )
}

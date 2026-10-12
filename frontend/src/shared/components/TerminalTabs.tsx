import { useState } from 'react'
import { terminal, useTerminal, type TerminalTab } from '../../store/terminal'
import { CliTag } from './CliTag'
import { NewTerminalButton } from './NewTerminalButton'
import { TerminalName } from './TerminalName'

/** The tab bar above the terminal (tabs layout, and Home). */
export function TerminalTabs({ onClose }: { onClose(tab: TerminalTab): void }) {
  const tabs = useTerminal((s) => s.tabs)
  const activeId = useTerminal((s) => s.activeId)
  const [editing, setEditing] = useState<string | null>(null)
  return (
    <div className="tabs-bar">
      <div className="tabs-list" role="tablist">
        {tabs.map((tab) => (
          <div key={tab.id} className={tab.id === activeId ? 'tabs-item on' : 'tabs-item'}>
            <button
              type="button"
              role="tab"
              aria-selected={tab.id === activeId}
              onClick={() => terminal.select(tab.id)}
              onDoubleClick={() => setEditing(tab.id)}
            >
              <CliTag cli={tab.cli} />
              <TerminalName tab={tab} editing={editing === tab.id} onDone={() => setEditing(null)} />
            </button>
            <button type="button" className="tabs-close" aria-label={`Close ${tab.name}`} onClick={() => onClose(tab)}>
              ×
            </button>
          </div>
        ))}
      </div>
      <NewTerminalButton />
    </div>
  )
}

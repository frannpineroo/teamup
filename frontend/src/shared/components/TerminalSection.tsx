import { useEffect, useRef, useState } from 'react'
import { terminal, useTerminal } from '../../store/terminal'
import { useDomain } from '../../store/workspace'
import { CliTag } from './CliTag'
import { useCloseTerminal } from './CloseTerminal'
import { NewTerminalButton } from './NewTerminalButton'
import { SideSection } from './SideSection'
import { TerminalName } from './TerminalName'

/** Terminals in the sidebar (sidebar layout): one row each, "•••" for Rename and Close. */
export function TerminalSection() {
  const tabs = useTerminal((s) => s.tabs)
  const activeId = useTerminal((s) => s.activeId)
  const { view } = useDomain()
  const [menu, setMenu] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const close = useCloseTerminal()
  const menuBox = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent) => {
      if (!menuBox.current?.contains(e.target as Node)) setMenu(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menu])

  return (
    <SideSection id="terminals" title="Terminals" action={<NewTerminalButton className="side-add" />}>
      {tabs.length === 0 && <p className="side-empty">No terminals</p>}
      {tabs.map((tab) => (
        <div
          key={tab.id}
          ref={menu === tab.id ? menuBox : undefined}
          className={view === 'terminal' && tab.id === activeId ? 'side-row on' : 'side-row'}
        >
          <button type="button" className="side-row-main" onClick={() => terminal.select(tab.id)}>
            <CliTag cli={tab.cli} />
            <TerminalName tab={tab} editing={editing === tab.id} onDone={() => setEditing(null)} />
            <i className="live-dot" aria-hidden />
          </button>
          <button
            type="button"
            className="side-row-more"
            aria-label={`${tab.name} actions`}
            aria-haspopup="menu"
            aria-expanded={menu === tab.id}
            onClick={() => setMenu(menu === tab.id ? null : tab.id)}
          >
            •••
          </button>
          {menu === tab.id && (
            <div className="row-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null)
                  setEditing(tab.id)
                }}
              >
                Rename
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null)
                  close.request(tab)
                }}
              >
                Close
              </button>
            </div>
          )}
        </div>
      ))}
      {close.dialog}
    </SideSection>
  )
}

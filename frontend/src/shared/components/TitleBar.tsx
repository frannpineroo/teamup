import type { CSSProperties, ReactNode } from 'react'
import { Button } from './Button'
import { icons } from './ui'

export function TitleBar({ sidebarOpen, onToggleSidebar, panelOpen, onTogglePanel, trailing }: {
  sidebarOpen?: boolean
  onToggleSidebar?(): void
  panelOpen?: boolean
  onTogglePanel?(): void
  /** Placed at the right end, outside the drag region. */
  trailing?: ReactNode
} = {}) {
  const noDrag = { '--wails-draggable': 'no-drag' } as CSSProperties
  return (
    <header
      role="banner"
      aria-label="Title bar"
      className="titlebar"
      style={{ '--wails-draggable': 'drag' } as CSSProperties}
    >
      {onToggleSidebar && (
        <Button
          variant="ghost"
          iconOnly
          icon={icons.sidebarLeft}
          aria-label="Toggle sidebar"
          title="Toggle sidebar ⌘E"
          aria-pressed={sidebarOpen}
          onClick={onToggleSidebar}
          style={noDrag}
        />
      )}
      <span />
      {onTogglePanel && (
        <Button
          variant="ghost"
          iconOnly
          icon={icons.sidebarRight}
          aria-label="Toggle panel"
          title="Toggle panel ⌘⇧D"
          aria-pressed={panelOpen}
          onClick={onTogglePanel}
          style={noDrag}
        />
      )}
      {trailing && <div style={noDrag}>{trailing}</div>}
    </header>
  )
}

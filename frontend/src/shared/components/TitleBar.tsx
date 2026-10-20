import type { CSSProperties } from 'react'
import { Button } from './Button'
import { icons } from './ui'

export function TitleBar({ sidebarOpen, onToggleSidebar, panelOpen, onTogglePanel }: {
  sidebarOpen?: boolean
  onToggleSidebar?(): void
  panelOpen?: boolean
  onTogglePanel?(): void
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
          aria-pressed={panelOpen}
          onClick={onTogglePanel}
          style={noDrag}
        />
      )}
    </header>
  )
}

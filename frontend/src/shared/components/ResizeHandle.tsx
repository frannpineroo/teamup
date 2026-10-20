import { useRef, useState } from 'react'
import { PANE_LIMITS, type Pane } from '../../lib/paneSizes'

export function ResizeHandle({ pane, side, width, onWidth, label }: {
  pane: Pane
  side: 'left' | 'right'
  width: number
  onWidth(px: number): void
  label: string
}) {
  const limits = PANE_LIMITS[pane]
  const drag = useRef<{ x: number; width: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const change = (px: number) => onWidth(Math.max(limits.min, Math.min(limits.max, px)))
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      tabIndex={0}
      className={`resize-handle ${side}${dragging ? ' dragging' : ''}`}
      onDoubleClick={() => onWidth(limits.initial)}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        change(width + (event.key === 'ArrowRight' ? 16 : -16))
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        drag.current = { x: event.clientX, width }
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
      }}
      onPointerMove={(event) => {
        if (!drag.current) return
        change(drag.current.width + (event.clientX - drag.current.x) * (side === 'right' ? 1 : -1))
      }}
      onPointerUp={(event) => {
        drag.current = null
        setDragging(false)
        event.currentTarget.releasePointerCapture(event.pointerId)
      }}
      onLostPointerCapture={() => { drag.current = null; setDragging(false) }}
    />
  )
}

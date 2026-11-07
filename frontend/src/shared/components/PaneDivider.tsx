import { useRef, useState } from 'react'

/** The parent is the split's rectangle, so dragging also works for nested splits. */
export function PaneDivider({ dir, ratio, onRatio, label }: {
  dir: 'row' | 'column'
  ratio: number
  onRatio(ratio: number): void
  label: string
}) {
  const bounds = useRef<DOMRect | null>(null)
  const [dragging, setDragging] = useState(false)
  const row = dir === 'row'
  const change = (value: number) => onRatio(Math.max(0.15, Math.min(0.85, value)))
  const stop = () => { bounds.current = null; setDragging(false) }
  return <div role="separator" aria-label={label} aria-orientation={row ? 'vertical' : 'horizontal'}
    aria-valuemin={0.15} aria-valuemax={0.85} aria-valuenow={ratio} tabIndex={0}
    className={`pane-divider ${dir}${dragging ? ' dragging' : ''}`}
    style={row ? { left: `${ratio * 100}%` } : { top: `${ratio * 100}%` }}
    onKeyDown={(event) => {
      const forward = row ? 'ArrowRight' : 'ArrowDown'
      const backward = row ? 'ArrowLeft' : 'ArrowUp'
      if (event.key !== forward && event.key !== backward) return
      event.preventDefault()
      change(ratio + (event.key === forward ? 0.05 : -0.05))
    }}
    onPointerDown={(event) => {
      if (event.button !== 0) return
      event.preventDefault()
      bounds.current = event.currentTarget.parentElement!.getBoundingClientRect()
      event.currentTarget.setPointerCapture(event.pointerId)
      setDragging(true)
    }}
    onPointerMove={(event) => {
      const rect = bounds.current
      if (!rect) return
      const size = row ? rect.width : rect.height
      if (size > 0) change(((row ? event.clientX : event.clientY) - (row ? rect.left : rect.top)) / size)
    }}
    onPointerUp={(event) => {
      if (!bounds.current) return
      stop()
      event.currentTarget.releasePointerCapture(event.pointerId)
    }}
    onPointerCancel={stop} onLostPointerCapture={stop}
  />
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { client } from '../../client'
import type { AgentClis } from '../../client/types'

/** Below the anchor, kept inside the window. */
function place(anchor: HTMLElement) {
  const r = anchor.getBoundingClientRect()
  return { top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 268)) }
}

/** The new-terminal menu: installed agent CLIs, a plain shell, then the known CLIs that are
 * not installed (picking one types its install command, never runs it). It renders on
 * <body>, anchored to its button, so no scrolling container can clip it. */
export function CliMenu({ anchor, onPick, onClose }: { anchor: HTMLElement; onPick: (cli: string) => void; onClose: () => void }) {
  const [result, setResult] = useState<AgentClis | null>(null)
  const [pos, setPos] = useState(() => place(anchor))
  const menu = useRef<HTMLDivElement>(null)

  const load = (refresh: boolean) => {
    void client.terminal.clis(refresh).then(setResult, () => setResult({ clis: [], failed: true }))
  }
  useEffect(() => load(false), [])
  useLayoutEffect(() => setPos(place(anchor)), [anchor])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (!menu.current?.contains(target) && !anchor.contains(target)) onClose()
    }
    // Focus usually stays in the terminal or on the anchor, so Escape is caught on the way
    // down, before it reaches the program in the terminal.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [anchor, onClose])

  const style = { top: pos.top, left: pos.left }
  if (!result) {
    return createPortal(<div ref={menu} className="cli-menu" style={style} role="menu" aria-label="New terminal" aria-busy />, document.body)
  }
  const installed = result.clis.filter((c) => c.installed)
  const missing = result.clis.filter((c) => !c.installed)

  return createPortal(
    <div ref={menu} className="cli-menu" style={style} role="menu" aria-label="New terminal">
      {result.failed && <p className="cli-menu-warn">Could not detect agent CLIs</p>}
      {installed.map((c) => (
        <button key={c.id} type="button" role="menuitem" className="menu-item" onClick={() => onPick(c.id)}>
          {c.name}
        </button>
      ))}
      <button type="button" role="menuitem" className="menu-item" onClick={() => onPick('')}>
        Shell
      </button>
      {missing.map((c) => (
        <button key={c.id} type="button" role="menuitem" className="menu-item cli-missing" onClick={() => onPick(c.id)}>
          {c.name}
          <span className="mute">Not installed · opens the install command</span>
        </button>
      ))}
      <button type="button" role="menuitem" className="menu-item cli-refresh" onClick={() => load(true)}>
        Detect again
      </button>
    </div>,
    document.body,
  )
}

import { useEffect, useRef } from 'react'
import { attachXterm, detachXterm } from '../../lib/xtermRegistry'
import type { TerminalTab } from '../../store/terminal'

/** The emulator outlives this slot and keeps receiving output while detached. */
export function TerminalView({ tab, visible, focused }: { tab: TerminalTab; visible: boolean; focused: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const handle = useRef<ReturnType<typeof attachXterm> | null>(null)
  useEffect(() => {
    if (!host.current) return
    handle.current = attachXterm(tab, host.current)
    return () => { detachXterm(tab.id); handle.current = null }
  }, [tab.id])
  useEffect(() => {
    if (!visible) return
    handle.current?.fit()
    if (focused) handle.current?.focus()
  }, [visible, focused])
  return <div ref={host} style={{ width: '100%', height: '100%' }} hidden={!visible} data-testid={`terminal-${tab.id}`} />
}

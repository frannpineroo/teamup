import { useEffect, useState, type KeyboardEvent } from 'react'
import { client } from '../client'
import type { AgentClis } from '../client/types'

/** The terminal panel's [+] menu: installed agent CLIs, a plain shell, then the known CLIs
 * that are not installed (picking one types its install command, never runs it). */
export function CliMenu({ onPick, onClose }: { onPick: (cli: string) => void; onClose: () => void }) {
  const [result, setResult] = useState<AgentClis | null>(null)

  const load = (refresh: boolean) => {
    void client.terminal.clis(refresh).then(setResult, () => setResult({ clis: [], failed: true }))
  }
  useEffect(() => load(false), [])

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    }
  }

  if (!result) return <div className="cli-menu" role="menu" aria-label="New terminal" aria-busy onKeyDown={onKeyDown} />
  const installed = result.clis.filter((c) => c.installed)
  const missing = result.clis.filter((c) => !c.installed)

  return (
    <div className="cli-menu" role="menu" aria-label="New terminal" onKeyDown={onKeyDown}>
      {result.failed && <p className="cli-menu-warn">Could not detect agent CLIs</p>}
      {installed.map((c) => (
        <button key={c.id} type="button" role="menuitem" onClick={() => onPick(c.id)}>
          {c.name}
        </button>
      ))}
      <button type="button" role="menuitem" onClick={() => onPick('')}>
        Shell
      </button>
      {missing.map((c) => (
        <button key={c.id} type="button" role="menuitem" className="cli-missing" onClick={() => onPick(c.id)}>
          {c.name}
          <span className="mute">Not installed · opens the install command</span>
        </button>
      ))}
      <button type="button" role="menuitem" className="cli-refresh" onClick={() => load(true)}>
        Detect again
      </button>
    </div>
  )
}

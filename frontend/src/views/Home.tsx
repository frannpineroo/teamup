import { useEffect, useState } from 'react'
import { useTerminal } from '../store/terminal'
import { Desk } from './Desk'

/** Home: Start with no project. Its terminals take the whole window as tabs; closing the
 * last one shows Start again. A fixed Start tab (or Ctrl+`) shows Start without closing
 * them, and picking or opening a terminal shows it again. */
export function Home() {
  const count = useTerminal((s) => s.tabs.length)
  const reveal = useTerminal((s) => s.reveal)
  const [showStart, setShowStart] = useState(false)
  useEffect(() => setShowStart(false), [reveal])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey && e.key === '`')) return
      e.preventDefault()
      setShowStart((s) => !s)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="home">
      {/* With no terminals Desk shows Start itself. */}
      <Desk visible start={{ on: count > 0 && showStart, onSelect: () => setShowStart(true) }} />
    </div>
  )
}

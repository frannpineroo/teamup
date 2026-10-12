import { useEffect, useState } from 'react'
import { Start } from '../shared/components/Start'
import { useTerminal } from '../store/terminal'
import { Desk } from './Desk'

/** Home: Start with no project. Its terminals take the whole window, listed as tabs;
 * closing the last one shows Start again. Ctrl+` switches between Start and them. */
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
  const startOverTerminals = count > 0 && showStart
  return (
    <div className="home">
      {/* With no terminals Desk shows Start itself. */}
      <Desk visible={!startOverTerminals} layout="tabs" />
      {startOverTerminals && <Start />}
    </div>
  )
}

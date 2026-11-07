import { useEffect, useState } from 'react'
import { useShortcuts } from '../lib/shortcuts'
import { useTerminal } from '../store/terminal'
import { Alerts } from '../shared/components/Alerts'
import { TitleBar } from '../shared/components/TitleBar'
import { ProfileMenu } from '../shared/components/ProfileMenu'
import { Account } from '../shared/components/settings/Account'
import { Appearance } from '../shared/components/settings/Appearance'
import { Desk } from './Desk'

/** Home: Start with no project. Its terminals take the whole window as tabs; closing the
 * last one shows Start again. A fixed Start tab (or Ctrl+`) shows Start without closing
 * them, and picking or opening a terminal shows it again. */
export function Home() {
  useShortcuts(() => {})
  const count = useTerminal((s) => s.tabs.length)
  const reveal = useTerminal((s) => s.reveal)
  const [settings, setSettings] = useState(false)
  const [section, setSection] = useState<'account' | 'appearance'>('account')
  const [showStart, setShowStart] = useState(false)
  useEffect(() => { setShowStart(false); setSettings(false) }, [reveal])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey && e.key === '`')) return
      e.preventDefault()
      setShowStart((s) => !s)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // Settings on Home has no sidebar to leave from: Escape goes back to Start.
  useEffect(() => {
    if (!settings) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettings(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [settings])
  return (
    <div className="home">
      <TitleBar
        trailing={
          <ProfileMenu
            placement="down"
            selected={settings}
            settingsLabel={settings ? 'Close settings' : 'Settings'}
            onSettings={() => setSettings((value) => !value)}
          />
        }
      />
      {settings && (
        <div className="home-settings">
          <nav className="settings-nav" aria-label="Settings sections">
            <button
              aria-current={section === 'account' ? 'page' : undefined}
              onClick={() => setSection('account')}
            >
              Account
            </button>
            <button
              aria-current={section === 'appearance' ? 'page' : undefined}
              onClick={() => setSection('appearance')}
            >
              Appearance
            </button>
          </nav>
          <section className="settings">
            <div className="settings-body">{section === 'account' ? <Account /> : <Appearance />}</div>
          </section>
        </div>
      )}
      {/* With no terminals Desk shows Start itself. */}
      <Desk visible={!settings} start={{ on: count > 0 && showStart, onSelect: () => setShowStart(true) }} />
      <div className="notification-stack">
        <Alerts />
      </div>
    </div>
  )
}

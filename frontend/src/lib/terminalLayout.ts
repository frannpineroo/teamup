/** Where open terminals are listed: rows in the sidebar or tabs above the terminal.
 * Per-device convenience in localStorage; a blocked or cleared store falls back to the
 * sidebar and never breaks the app. */

export type TerminalLayout = 'sidebar' | 'tabs'

const KEY = 'teamup.terminalLayout'

export function loadTerminalLayout(): TerminalLayout {
  try {
    return localStorage.getItem(KEY) === 'tabs' ? 'tabs' : 'sidebar'
  } catch {
    return 'sidebar'
  }
}

export function saveTerminalLayout(layout: TerminalLayout): void {
  try {
    localStorage.setItem(KEY, layout)
  } catch {
    // Not persisted; the choice still holds for this session.
  }
}

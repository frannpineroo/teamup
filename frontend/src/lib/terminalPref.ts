/** Height of the terminal panel. Per-device convenience in localStorage; a blocked or
 * cleared store falls back to the default and never breaks the app. */

const KEY = 'teamup.terminalHeight'
export const DEFAULT_TERMINAL_HEIGHT = 280
export const MIN_TERMINAL_HEIGHT = 120

export function loadTerminalHeight(): number {
  try {
    const n = Number(localStorage.getItem(KEY))
    return Number.isFinite(n) && n >= MIN_TERMINAL_HEIGHT ? n : DEFAULT_TERMINAL_HEIGHT
  } catch {
    return DEFAULT_TERMINAL_HEIGHT
  }
}

export function saveTerminalHeight(px: number): void {
  try {
    localStorage.setItem(KEY, String(Math.round(px)))
  } catch {
    // Not persisted; the height still holds for this session.
  }
}

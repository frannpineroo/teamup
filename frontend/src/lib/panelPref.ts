/** Whether the right-hand context panel is open. Per-device convenience, so it lives in
 * localStorage; a blocked or cleared store falls back to closed and never breaks the app. */

const KEY = 'teamup.panelOpen'

export function loadPanelOpen(): boolean {
  try {
    return localStorage.getItem(KEY) === 'true'
  } catch {
    return false
  }
}

export function savePanelOpen(open: boolean): void {
  try {
    localStorage.setItem(KEY, String(open))
  } catch {
    // Not persisted; the choice still holds for this session.
  }
}

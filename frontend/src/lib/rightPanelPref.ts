/** Which tab the right panel shows. Per-device convenience; falls back to Files. */
export type RightTab = 'files' | 'git' | 'sessions'

const KEY = 'teamup.rightTab'

export function loadRightTab(): RightTab {
  try {
    const saved = localStorage.getItem(KEY)
    return saved === 'git' || saved === 'sessions' ? saved : 'files'
  } catch {
    return 'files'
  }
}

export function saveRightTab(tab: RightTab): void {
  try {
    localStorage.setItem(KEY, tab)
  } catch {
    // Not persisted; the choice still holds for this session.
  }
}

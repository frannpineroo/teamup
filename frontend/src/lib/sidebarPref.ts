/** Whether the left sidebar and each of its sections are open. Per-device convenience in
 * localStorage; a blocked or cleared store falls back to the default and never breaks the
 * app. */

const SIDEBAR = 'teamup.sidebarOpen'
const section = (id: string) => `teamup.section.${id}`

export function loadSidebarOpen(): boolean {
  try {
    return localStorage.getItem(SIDEBAR) !== 'false'
  } catch {
    return true
  }
}

export function saveSidebarOpen(open: boolean): void {
  try {
    localStorage.setItem(SIDEBAR, String(open))
  } catch {
    // Not persisted; the choice still holds for this session.
  }
}

export function loadSectionOpen(id: string, fallback = true): boolean {
  try {
    const saved = localStorage.getItem(section(id))
    return saved === null ? fallback : saved !== 'false'
  } catch {
    return fallback
  }
}

export function saveSectionOpen(id: string, open: boolean): void {
  try {
    localStorage.setItem(section(id), String(open))
  } catch {
    // Not persisted; the choice still holds for this session.
  }
}

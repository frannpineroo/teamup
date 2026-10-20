export type Pane = 'sidebar' | 'panel'
export const PANE_LIMITS: Record<Pane, { min: number; max: number; initial: number }> = {
  sidebar: { min: 200, max: 420, initial: 248 },
  panel: { min: 260, max: 560, initial: 320 },
}

export function loadPaneWidth(pane: Pane): number {
  const { min, max, initial } = PANE_LIMITS[pane]
  try {
    const raw = localStorage.getItem(`teamup.pane.${pane}`)
    const value = raw === null || raw.trim() === '' ? NaN : Number(raw)
    return Number.isFinite(value) && value >= min && value <= max ? value : initial
  } catch {
    return initial
  }
}

export function savePaneWidth(pane: Pane, px: number): void {
  try {
    localStorage.setItem(`teamup.pane.${pane}`, String(px))
  } catch {
    // The width still applies in this session.
  }
}

/** Keep 420px for content, shrinking the right panel before the sidebar. */
export function fitPanes(window: number, rail: number, sidebar: number | null, panel: number | null) {
  const clamp = (pane: Pane, value: number | null) => value === null ? null : Math.max(PANE_LIMITS[pane].min, Math.min(PANE_LIMITS[pane].max, value))
  sidebar = clamp('sidebar', sidebar)
  panel = clamp('panel', panel)
  let excess = Math.max(0, rail + (sidebar ?? 0) + (panel ?? 0) + 420 - window)
  if (panel !== null) {
    const shrink = Math.min(excess, panel - PANE_LIMITS.panel.min)
    panel -= shrink
    excess -= shrink
  }
  if (sidebar !== null) sidebar -= Math.min(excess, sidebar - PANE_LIMITS.sidebar.min)
  return { sidebar, panel }
}

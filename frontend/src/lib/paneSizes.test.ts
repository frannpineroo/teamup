import { afterEach, expect, it } from 'vitest'
import { fitPanes, loadPaneWidth, PANE_LIMITS, savePaneWidth } from './paneSizes'

afterEach(() => localStorage.clear())
it('uses valid saved widths and defaults for missing or invalid values', () => {
  for (const pane of ['sidebar', 'panel'] as const) {
    expect(loadPaneWidth(pane)).toBe(PANE_LIMITS[pane].initial)
    for (const invalid of ['abc', '90', '9000', '']) {
      localStorage.setItem(`teamup.pane.${pane}`, invalid)
      expect(loadPaneWidth(pane)).toBe(PANE_LIMITS[pane].initial)
    }
    savePaneWidth(pane, 300)
    expect(loadPaneWidth(pane)).toBe(300)
  }
})
it('preserves the center by shrinking panel first, then sidebar', () => {
  expect(fitPanes(1024, 56, 400, 500)).toEqual({ sidebar: 288, panel: 260 })
  expect(fitPanes(1024, 56, null, null)).toEqual({ sidebar: null, panel: null })
  expect(fitPanes(1024, 56, 400, null)).toEqual({ sidebar: 400, panel: null })
})

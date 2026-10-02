import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadSectionOpen, loadSidebarOpen, saveSectionOpen, saveSidebarOpen } from './sidebarPref'

describe('sidebarPref', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('defaults to open and remembers', () => {
    expect(loadSidebarOpen()).toBe(true)
    expect(loadSectionOpen('repository')).toBe(true)
    saveSidebarOpen(false)
    saveSectionOpen('repository', false)
    expect(loadSidebarOpen()).toBe(false)
    expect(loadSectionOpen('repository')).toBe(false)
  })

  it('uses the fallback until the section was toggled', () => {
    expect(loadSectionOpen('connected', false)).toBe(false)
    saveSectionOpen('connected', true)
    expect(loadSectionOpen('connected', false)).toBe(true)
  })

  it('falls back when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(loadSidebarOpen()).toBe(true)
    expect(loadSectionOpen('terminals')).toBe(true)
    expect(loadSectionOpen('connected', false)).toBe(false)
  })
})

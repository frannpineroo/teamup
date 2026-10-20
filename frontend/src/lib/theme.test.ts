import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyTheme, loadTheme, saveTheme } from './theme'

afterEach(() => {
  applyTheme('dark')()
  localStorage.removeItem('teamup.theme')
  delete document.documentElement.dataset.theme
  vi.unstubAllGlobals()
})

describe('theme', () => {
  it('loads valid preferences and defaults to system', () => {
    localStorage.removeItem('teamup.theme')
    expect(loadTheme()).toBe('system')
    saveTheme('light')
    expect(loadTheme()).toBe('light')
    localStorage.setItem('teamup.theme', 'garbage')
    expect(loadTheme()).toBe('system')
  })

  it('applies dark directly', () => {
    applyTheme('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('follows OS changes until unsubscribed', () => {
    const listeners = new Set<() => void>()
    const media = {
      matches: true,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }
    vi.stubGlobal('matchMedia', () => media)
    const stop = applyTheme('system')
    expect(document.documentElement.dataset.theme).toBe('light')
    media.matches = false
    listeners.forEach((listener) => listener())
    expect(document.documentElement.dataset.theme).toBe('dark')
    stop()
    media.matches = true
    listeners.forEach((listener) => listener())
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})

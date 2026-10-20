import { afterEach, describe, expect, it } from 'vitest'
import { onThemeChange } from './theme'
import { terminalTheme } from './terminalTheme'

const root = document.documentElement

afterEach(() => {
  root.removeAttribute('style')
  delete root.dataset.theme
})

describe('terminalTheme', () => {
  it('takes cursor and selection from tokens that exist', () => {
    root.style.setProperty('--bg', '#1b1b1b')
    root.style.setProperty('--text', '#ececec')
    root.style.setProperty('--sel', '#2c2c2c')
    root.dataset.theme = 'dark'
    const t = terminalTheme()
    expect(t).toMatchObject({ background: '#1b1b1b', foreground: '#ececec', cursor: '#ececec', selectionBackground: '#2c2c2c' })
    expect(t.white).toBeUndefined() // xterm's own palette suits a dark background
  })

  it('uses a palette readable on white in the light theme', () => {
    root.dataset.theme = 'light'
    const t = terminalTheme()
    expect(t.white).toBeDefined()
    expect(t.yellow).toBeDefined()
    expect(t.white).not.toBe('#ffffff')
  })
})

describe('onThemeChange', () => {
  it('calls back when the theme attribute changes, until unsubscribed', async () => {
    let calls = 0
    const off = onThemeChange(() => (calls += 1))
    root.dataset.theme = 'light'
    await Promise.resolve()
    expect(calls).toBe(1)
    off()
    root.dataset.theme = 'dark'
    await Promise.resolve()
    expect(calls).toBe(1)
  })
})

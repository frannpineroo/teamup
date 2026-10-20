export type ThemePref = 'system' | 'dark' | 'light'

const KEY = 'teamup.theme'
let unsubscribe: (() => void) | undefined

export function loadTheme(): ThemePref {
  try {
    const pref = localStorage.getItem(KEY)
    return pref === 'dark' || pref === 'light' ? pref : 'system'
  } catch {
    return 'system'
  }
}

export function saveTheme(pref: ThemePref): void {
  try {
    localStorage.setItem(KEY, pref)
  } catch {
    // The preference still applies for this session.
  }
}

/** Applies the preference and keeps System in sync with the OS. */
export function applyTheme(pref: ThemePref): () => void {
  unsubscribe?.()
  const media = window.matchMedia?.('(prefers-color-scheme: light)')
  const update = () => {
    document.documentElement.dataset.theme = pref === 'system' ? (media?.matches ? 'light' : 'dark') : pref
  }
  update()
  if (pref === 'system') media?.addEventListener('change', update)
  const cleanup = () => media?.removeEventListener('change', update)
  unsubscribe = cleanup
  return cleanup
}

/** Calls back whenever the applied theme changes (a pick in Settings or macOS switching). */
export function onThemeChange(cb: () => void): () => void {
  const observer = new MutationObserver(cb)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}

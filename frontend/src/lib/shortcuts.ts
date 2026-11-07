import { useEffect, useRef } from 'react'

export type Shortcut =
  | { id: 'new-tab' | 'close-pane' | 'close-worktree-tabs' | 'split' | 'toggle-sidebar' | 'toggle-panel' | 'search' | 'prev-tab' | 'next-tab' }
  | { id: 'go-to-tab'; n: number }

type Key = Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'code' | 'key'>

export function shortcutFor(e: Key): Shortcut | null {
  if (!e.metaKey || e.ctrlKey || e.altKey) return null
  if (e.shiftKey) {
    if (e.code === 'KeyW') return { id: 'close-worktree-tabs' }
    if (e.code === 'KeyD') return { id: 'toggle-panel' }
    if (e.code === 'BracketLeft' || e.key === '[' || e.key === '{') return { id: 'prev-tab' }
    if (e.code === 'BracketRight' || e.key === ']' || e.key === '}') return { id: 'next-tab' }
    return null
  }
  switch (e.code) {
    case 'KeyT': return { id: 'new-tab' }
    case 'KeyW': return { id: 'close-pane' }
    case 'KeyD': return { id: 'split' }
    case 'KeyE': return { id: 'toggle-sidebar' }
    case 'KeyP': return { id: 'search' }
  }
  if (/^Digit[1-9]$/.test(e.code)) return { id: 'go-to-tab', n: Number(e.code.slice(-1)) }
  return null
}

export const NEWLINE = '\n'

export function isShiftEnter(e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey' | 'isComposing'>): boolean {
  return e.key === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing
}

export function dialogOpen(): boolean {
  return document.querySelector('[role=dialog]') !== null
}

const handlers = new Set<(s: Shortcut) => void>()

function onKey(e: KeyboardEvent) {
  const shortcut = shortcutFor(e)
  if (!shortcut) return
  e.preventDefault()
  e.stopPropagation()
  for (const handle of handlers) handle(shortcut)
}

/** One capture listener consumes app shortcuts before inputs and xterm receive them. */
export function useShortcuts(handle: (s: Shortcut) => void): void {
  const current = useRef(handle)
  current.current = handle
  useEffect(() => {
    const dispatch = (s: Shortcut) => current.current(s)
    if (handlers.size === 0) window.addEventListener('keydown', onKey, true)
    handlers.add(dispatch)
    return () => {
      handlers.delete(dispatch)
      if (handlers.size === 0) window.removeEventListener('keydown', onKey, true)
    }
  }, [])
}

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { dialogOpen, isShiftEnter, shortcutFor, useShortcuts } from './shortcuts'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })

it('maps each shortcut', () => {
  const cases: [KeyboardEventInit, object][] = [
    [{ code: 'KeyT' }, { id: 'new-tab' }],
    [{ code: 'KeyW' }, { id: 'close-pane' }],
    [{ code: 'KeyW', shiftKey: true }, { id: 'close-worktree-tabs' }],
    [{ code: 'KeyD' }, { id: 'split' }],
    [{ code: 'KeyD', shiftKey: true }, { id: 'toggle-panel' }],
    [{ code: 'KeyE' }, { id: 'toggle-sidebar' }],
    [{ code: 'KeyP' }, { id: 'search' }],
    [{ code: 'Digit3' }, { id: 'go-to-tab', n: 3 }],
    [{ code: 'BracketLeft', shiftKey: true }, { id: 'prev-tab' }],
    [{ code: 'BracketRight', shiftKey: true }, { id: 'next-tab' }],
    [{ code: 'IntlBackslash', key: '{', shiftKey: true }, { id: 'prev-tab' }],
    [{ code: 'IntlBackslash', key: '}', shiftKey: true }, { id: 'next-tab' }],
    [{ key: '[', shiftKey: true }, { id: 'prev-tab' }],
    [{ key: ']', shiftKey: true }, { id: 'next-tab' }],
  ]
  for (const [event, expected] of cases) expect(shortcutFor(key({ metaKey: true, ...event }))).toEqual(expected)
})

it('ignores Ctrl and Option and leaves unrelated shortcuts alone', () => {
  for (const event of [
    { ctrlKey: true, code: 'KeyD' },
    { metaKey: true, ctrlKey: true, code: 'KeyD' },
    { metaKey: true, altKey: true, code: 'KeyT' },
    { metaKey: true, code: 'Digit0' },
    { metaKey: true, code: 'KeyK' },
  ]) expect(shortcutFor(key(event))).toBeNull()
})

it('recognizes Shift+Enter only without other modifiers or composition', () => {
  expect(isShiftEnter(key({ key: 'Enter', shiftKey: true }))).toBe(true)
  for (const extra of [{ shiftKey: false }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }, { key: 'a' }]) {
    expect(isShiftEnter(key({ key: 'Enter', shiftKey: true, ...extra }))).toBe(false)
  }
})

it('consumes recognized shortcuts in capture, including unused shortcuts in an input', () => {
  const handle = vi.fn()
  renderHook(() => useShortcuts(handle))
  const input = document.createElement('input')
  document.body.append(input)
  const bubble = vi.fn()
  input.addEventListener('keydown', bubble)
  const event = key({ metaKey: true, code: 'KeyE' })
  input.dispatchEvent(event)
  expect(handle).toHaveBeenCalledWith({ id: 'toggle-sidebar' })
  expect(event.defaultPrevented).toBe(true)
  expect(bubble).not.toHaveBeenCalled()
  const close = key({ metaKey: true, code: 'KeyW' })
  input.dispatchEvent(close)
  expect(close.defaultPrevented).toBe(true)
  const palette = key({ metaKey: true, code: 'KeyK' })
  input.dispatchEvent(palette)
  expect(palette.defaultPrevented).toBe(false)
})

it('shares capture dispatch across subscribers and uses current handlers until unmounted', () => {
  const first = vi.fn()
  const next = vi.fn()
  const second = vi.fn()
  const hook = renderHook(({ handle }) => useShortcuts(handle), { initialProps: { handle: first } })
  const other = renderHook(() => useShortcuts(second))
  hook.rerender({ handle: next })
  act(() => window.dispatchEvent(key({ metaKey: true, code: 'KeyT' })))
  expect(first).not.toHaveBeenCalled()
  expect(next).toHaveBeenCalledTimes(1)
  expect(second).toHaveBeenCalledTimes(1)
  hook.unmount()
  other.unmount()
  expect(window.dispatchEvent(key({ metaKey: true, code: 'KeyW' }))).toBe(true)
})

it('⌘W with focus in a text field outside Desk does not close anything', () => {
  const close = vi.fn()
  const deskVisible = false
  renderHook(() => useShortcuts((s) => {
    if (s.id === 'close-pane' && !dialogOpen() && deskVisible) close()
  }))
  const input = document.createElement('input')
  document.body.append(input)
  input.focus()
  const event = key({ metaKey: true, code: 'KeyW' })
  input.dispatchEvent(event)
  expect(close).not.toHaveBeenCalled()
  expect(event.defaultPrevented).toBe(true)
})

it('detects open dialogs for handlers that must skip actions', () => {
  expect(dialogOpen()).toBe(false)
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  document.body.append(dialog)
  expect(dialogOpen()).toBe(true)
})

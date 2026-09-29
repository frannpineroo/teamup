import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTypingApi, typingText } from './typing'

describe('typing store', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('keeps an actor for 5 s after their last frame', () => {
    const api = createTypingApi()
    api.note('t1', 'user-2')
    vi.advanceTimersByTime(4000)
    api.note('t1', 'user-2')
    vi.advanceTimersByTime(4000)
    expect(api.get('t1')).toEqual(['user-2'])
    vi.advanceTimersByTime(1001)
    expect(api.get('t1')).toEqual([])
  })

  it('clears an actor at once and notifies only that thread', () => {
    const api = createTypingApi()
    const t1 = vi.fn()
    const t2 = vi.fn()
    api.subscribe('t1', t1)
    api.subscribe('t2', t2)
    api.note('t1', 'user-2')
    api.clear('t1', 'user-2')
    expect(api.get('t1')).toEqual([])
    expect(t1).toHaveBeenCalledTimes(2)
    expect(t2).not.toHaveBeenCalled()
  })

  it('phrases one, two and many', () => {
    expect(typingText([])).toBeNull()
    expect(typingText(['Ana'])).toBe('Ana is typing…')
    expect(typingText(['Ana', 'Beto'])).toBe('Ana and Beto are typing…')
    expect(typingText(['Ana', 'Beto', 'Caro'])).toBe('Several people are typing…')
  })
})

import { describe, expect, it, vi } from 'vitest'
import { createTerminalRouter, decodeBase64 } from './terminalEvents'

const bytes = (s: string) => new TextEncoder().encode(s)

describe('terminal router', () => {
  it('delivers data to the subscriber of that id only', () => {
    const r = createTerminalRouter()
    const a = vi.fn()
    const b = vi.fn()
    r.onData('a', a)
    r.onData('b', b)
    r.data('a', bytes('hi'))
    expect(a).toHaveBeenCalledWith(bytes('hi'))
    expect(b).not.toHaveBeenCalled()
  })

  it('keeps output that arrives before anyone subscribes, in order', () => {
    const r = createTerminalRouter()
    r.data('a', bytes('one '))
    r.data('a', bytes('two'))
    const got: string[] = []
    r.onData('a', (d) => got.push(new TextDecoder().decode(d)))
    expect(got).toEqual(['one ', 'two'])
  })

  it('keeps an early exit too', () => {
    const r = createTerminalRouter()
    r.exit('a', 3)
    const cb = vi.fn()
    r.onExit('a', cb)
    expect(cb).toHaveBeenCalledWith(3)
  })

  it('stops delivering after unsubscribe and drops buffers on forget', () => {
    const r = createTerminalRouter()
    const cb = vi.fn()
    const off = r.onData('a', cb)
    off()
    r.data('a', bytes('late'))
    expect(cb).not.toHaveBeenCalled()
    r.forget('a')
    const again = vi.fn()
    r.onData('a', again)
    expect(again).not.toHaveBeenCalled()
  })

  it('hands bytes through untouched, even a UTF-8 sequence split in two', () => {
    const r = createTerminalRouter()
    const all = bytes('ñ')
    const got: number[] = []
    r.onData('a', (d) => got.push(...d))
    r.data('a', all.slice(0, 1))
    r.data('a', all.slice(1))
    expect(new TextDecoder().decode(new Uint8Array(got))).toBe('ñ')
  })

  it('decodes base64 to bytes', () => {
    expect([...decodeBase64('w7E=')]).toEqual([...bytes('ñ')])
  })
})

import { describe, expect, it, vi } from 'vitest'
import { BridgeClient, bridgeError } from './bridgeClient'
import { ApiError } from './types'

describe('bridgeError', () => {
  it('turns a Wails rejection with a {code, message} cause into an ApiError', () => {
    const err = bridgeError(Object.assign(new Error('x'), { cause: { code: 'not_a_repo', message: 'nope' } }))
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ code: 'not_a_repo', message: 'nope' })
  })

  it('accepts the cause as a JSON string', () => {
    const err = bridgeError(Object.assign(new Error('x'), { cause: '{"code":"clone_failed","message":"Repository not found."}' }))
    expect(err).toMatchObject({ code: 'clone_failed', message: 'Repository not found.' })
  })

  it('leaves anything else alone', () => {
    const original = new Error('plain')
    expect(bridgeError(original)).toBe(original)
  })
})

describe('BridgeClient.terminal', () => {
  it('decodes terminal:data by id and passes open through', async () => {
    const listeners: Record<string, (e: { data: unknown }) => void> = {}
    const api = {
      TerminalOpen: vi.fn(async () => ({ id: 't1', cli: 'claude', title: 'Claude Code', active: false })),
      TerminalWrite: vi.fn(async () => {}),
    }
    Object.assign(window, {
      teamup: api,
      wails: { Events: { On: (name: string, cb: (e: { data: unknown }) => void) => ((listeners[name] = cb), () => {}) } },
    })
    const client = new BridgeClient()
    // Output before open resolves is held for the view.
    listeners['terminal:data']({ data: { id: 't1', data: btoa('prompt$ ') } })
    const info = await client.terminal.open('claude', 80, 24)
    expect(api.TerminalOpen).toHaveBeenCalledWith('claude', '', 0, '', 80, 24)
    await client.terminal.open('claude', 80, 24, { id: 'task-12', seq: 12 })
    expect(api.TerminalOpen).toHaveBeenLastCalledWith('claude', 'task-12', 12, '', 80, 24)
    await client.terminal.open('claude', 80, 24, { id: 'task-12', seq: 12, prompt: 'P' })
    expect(api.TerminalOpen).toHaveBeenLastCalledWith('claude', 'task-12', 12, 'P', 80, 24)
    const got: string[] = []
    client.terminal.onData(info.id, (b) => got.push(new TextDecoder().decode(b)))
    listeners['terminal:data']({ data: { id: 't2', data: btoa('other') } })
    expect(got).toEqual(['prompt$ '])
    const exit = vi.fn()
    client.terminal.onExit('t1', exit)
    listeners['terminal:exit']({ data: { id: 't1', code: 0 } })
    expect(exit).toHaveBeenCalledWith(0)
    client.terminal.write('t1', 'ls\r')
    expect(api.TerminalWrite).toHaveBeenCalledWith('t1', 'ls\r')
    delete (window as { teamup?: unknown }).teamup
    delete (window as { wails?: unknown }).wails
  })
})

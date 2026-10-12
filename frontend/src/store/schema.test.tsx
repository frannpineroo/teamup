import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

let client: FakeClient
let mod: typeof import('./schema')

beforeEach(async () => {
  client = installFakeClient()
  mod = await import('./schema')
  mod.resetSchemaStore()
})

afterEach(() => {
  vi.useRealTimers()
})

function Probe({ ws, active, k, onRender }: { ws: string; active: boolean; k: number; onRender: () => void }) {
  mod.useSchemaSync(ws, active, k)
  mod.useSchema((s) => s.data)
  onRender()
  return null
}

describe('schema store', () => {
  it('loads, then sends the stamp; unchanged keeps the same data', async () => {
    await act(() => mod.schema.load('ws-1'))
    const first = mod.schema.getState().data
    expect(mod.schema.getState().status).toBe('ready')
    expect(first?.current.tables.map((t) => t.name)).toEqual(['posts', 'users'])
    client.git.schema.mockResolvedValueOnce({ stamp: 's1', unchanged: true })
    await act(() => mod.schema.load('ws-1'))
    expect(client.git.schema).toHaveBeenLastCalledWith('s1')
    expect(mod.schema.getState().data).toBe(first)
  })

  it('an error keeps the last data', async () => {
    await act(() => mod.schema.load('ws-1'))
    client.git.schema.mockRejectedValueOnce(new Error('boom'))
    await act(() => mod.schema.load('ws-1'))
    expect(mod.schema.getState().status).toBe('error')
    expect(mod.schema.getState().data).not.toBeNull()
  })

  it('another project starts from scratch', async () => {
    await act(() => mod.schema.load('ws-1'))
    act(() => mod.schema.select('users'))
    client.git.schema.mockImplementationOnce(() => new Promise(() => {}))
    void mod.schema.load('ws-2')
    expect(mod.schema.getState()).toMatchObject({ workspaceId: 'ws-2', data: null, selected: null, stamp: '' })
  })

  it('polls every 3 s only while active, and unchanged does not re-render', async () => {
    vi.useFakeTimers()
    const renders = vi.fn()
    const view = render(<Probe ws="ws-1" active k={0} onRender={renders} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(client.git.schema).toHaveBeenCalledTimes(1)
    client.git.schema.mockResolvedValue({ stamp: 's1', unchanged: true })
    const before = renders.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(mod.SCHEMA_POLL_MS))
    expect(client.git.schema).toHaveBeenCalledTimes(2)
    expect(renders.mock.calls.length).toBe(before)
    view.rerender(<Probe ws="ws-1" active={false} k={0} onRender={renders} />)
    await act(() => vi.advanceTimersByTimeAsync(mod.SCHEMA_POLL_MS * 3))
    expect(client.git.schema).toHaveBeenCalledTimes(2)
  })

  it('reloads when the refresh key changes', async () => {
    const view = render(<Probe ws="ws-1" active k={0} onRender={() => {}} />)
    await act(async () => {})
    view.rerender(<Probe ws="ws-1" active k={1} onRender={() => {}} />)
    await act(async () => {})
    expect(client.git.schema).toHaveBeenCalledTimes(2)
  })

  it('select with center bumps centerSeq; filter is kept', () => {
    act(() => mod.schema.select('users', true))
    act(() => mod.schema.setFilter('us'))
    expect(mod.schema.getState()).toMatchObject({ selected: 'users', centerSeq: 1, filter: 'us' })
  })
})

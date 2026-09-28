import { act, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const file = (content: string) => ({ path: 'a.ts', content, binary: false, size: 1, sha: 's' })

describe('git file requests (7.15)', () => {
  it('opening the same file again while it loads does not ask for it twice', async () => {
    const client = await freshClient()
    const gate = deferred<ReturnType<typeof file>>()
    client.git.file.mockReturnValue(gate.promise)
    const ctx = await bootWorkspace({}, undefined, { client })
    await act(async () => {
      ctx.store.openFile('a.ts')
      ctx.store.openFile('a.ts')
      ctx.store.openFile('a.ts')
    })
    expect(client.git.file).toHaveBeenCalledTimes(1)
    expect(client.git.diff).toHaveBeenCalledTimes(1)
    await act(async () => gate.resolve(file('done')))
    await waitFor(() => expect(ctx.store.gitFiles['a.ts']?.status).toBe('ready'))
    // Cached now: opening it again is free too.
    await act(async () => ctx.store.openFile('a.ts'))
    expect(client.git.file).toHaveBeenCalledTimes(1)
  })

  it('a newer request wins over an older one that resolves late', async () => {
    const client = await freshClient()
    const first = deferred<ReturnType<typeof file>>()
    const second = deferred<ReturnType<typeof file>>()
    client.git.file.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const ctx = await bootWorkspace({}, undefined, { client })
    await act(async () => {
      ctx.store.reloadGitFile('a.ts')
      ctx.store.reloadGitFile('a.ts')
    })
    await act(async () => second.resolve(file('new')))
    await waitFor(() => expect(ctx.store.gitFiles['a.ts']).toMatchObject({ status: 'ready', content: 'new' }))
    await act(async () => first.resolve(file('old')))
    expect(ctx.store.gitFiles['a.ts']).toMatchObject({ status: 'ready', content: 'new' })
  })

  it('a stale failure does not overwrite a newer result', async () => {
    const client = await freshClient()
    const first = deferred<ReturnType<typeof file>>()
    client.git.file.mockReturnValueOnce(first.promise).mockResolvedValueOnce(file('fresh'))
    const ctx = await bootWorkspace({}, undefined, { client })
    await act(async () => {
      ctx.store.reloadGitFile('a.ts')
      ctx.store.reloadGitFile('a.ts')
    })
    await waitFor(() => expect(ctx.store.gitFiles['a.ts']).toMatchObject({ status: 'ready', content: 'fresh' }))
    await act(async () => {
      first.promise.catch(() => {})
      first.resolve(Promise.reject(new Error('boom')) as never)
    })
    expect(ctx.store.gitFiles['a.ts']).toMatchObject({ status: 'ready', content: 'fresh' })
  })
})

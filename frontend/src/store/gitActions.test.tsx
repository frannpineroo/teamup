import { act, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../client/types'
import { bootWorkspace, freshClient } from '../test/boot'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function boot() {
  const client = await freshClient()
  let actions: import('./gitActions').GitActions | null = null
  const probe = async () => {
    const { useGitActions } = await import('./gitActions')
    function Probe() {
      actions = useGitActions()
      return <span data-testid="busy">{String(actions.busy)}</span>
    }
    return <Probe />
  }
  const ctx = await bootWorkspace({}, probe, { client })
  await waitFor(() => expect(actions?.sync).not.toBeNull())
  return { client, get store() { return ctx.store }, get actions() { return actions! } }
}

describe('useGitActions', () => {
  it('loads sync for a linked folder', async () => {
    const { actions, client } = await boot()
    expect(client.git.sync).toHaveBeenCalled()
    expect(actions.sync).toEqual({ upstream: 'origin/main', ahead: 0, behind: 0, detached: false, hasRemote: true })
  })

  it('commits, reloads git and sync, and toasts', async () => {
    const t = await boot()
    const syncCalls = t.client.git.sync.mock.calls.length
    const statusCalls = t.client.git.status.mock.calls.length
    let ok = false
    await act(async () => {
      ok = await t.actions.commit(['a.ts', 'b.ts'], 'Fix')
    })
    expect(ok).toBe(true)
    expect(t.client.git.commit).toHaveBeenCalledWith(['a.ts', 'b.ts'], 'Fix')
    await waitFor(() => expect(t.client.git.status.mock.calls.length).toBeGreaterThan(statusCalls))
    expect(t.client.git.sync.mock.calls.length).toBeGreaterThan(syncCalls)
    await waitFor(() => expect(t.store.toasts.map((x) => x.text)).toContain('Committed 2 files'))
  })

  it('keeps the error and the code when an action fails', async () => {
    const t = await boot()
    t.client.git.pull.mockRejectedValueOnce(new ApiError('diverged', 'Not possible to fast-forward, aborting.'))
    let ok = true
    await act(async () => {
      ok = await t.actions.pull()
    })
    expect(ok).toBe(false)
    expect(t.actions.error).toEqual({ code: 'diverged', message: 'Not possible to fast-forward, aborting.' })
    act(() => t.actions.dismissError())
    expect(t.actions.error).toBeNull()
  })

  it('runs one action at a time', async () => {
    const t = await boot()
    let release!: () => void
    t.client.git.push.mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
    let first!: Promise<boolean>
    act(() => {
      first = t.actions.push()
    })
    await waitFor(() => expect(screen.getByTestId('busy').textContent).toBe('push'))
    let second = true
    await act(async () => {
      second = await t.actions.push()
    })
    expect(second).toBe(false)
    expect(t.client.git.push).toHaveBeenCalledTimes(1)
    await act(async () => {
      release()
      await first
    })
    expect(screen.getByTestId('busy').textContent).toBe('null')
  })

  it('names the upstream or the published branch in the toast', async () => {
    const t = await boot()
    await act(async () => void (await t.actions.push()))
    await waitFor(() => expect(t.store.toasts.map((x) => x.text)).toContain('Pushed to origin/main'))
    t.client.git.sync.mockResolvedValue({ upstream: '', ahead: 0, behind: 0, detached: false, hasRemote: true })
    t.client.git.folder.mockResolvedValue({ path: '/repo', state: 'linked', branch: 'develop' })
    await act(async () => void (await t.actions.checkout('develop')))
    await waitFor(() => expect(t.actions.sync?.upstream).toBe(''))
    await act(async () => void (await t.actions.push()))
    await waitFor(() => expect(t.store.toasts.map((x) => x.text)).toContain('Published develop'))
  })

  it('fetches as a busy action and reloads sync without a toast', async () => {
    const t = await boot()
    let release!: () => void
    t.client.git.fetch.mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
    t.client.git.sync.mockResolvedValue({ upstream: 'origin/main', ahead: 0, behind: 2, detached: false, hasRemote: true })
    let done!: Promise<boolean>
    act(() => {
      done = t.actions.fetch()
    })
    await waitFor(() => expect(screen.getByTestId('busy').textContent).toBe('fetch'))
    let ok = false
    await act(async () => {
      release()
      ok = await done
    })
    expect(ok).toBe(true)
    expect(t.actions.sync?.behind).toBe(2)
    expect(t.store.toasts).toEqual([])
    expect(t.actions.error).toBeNull()
  })

  it('reports a failed fetch without the error banner', async () => {
    const t = await boot()
    t.client.git.fetch.mockRejectedValueOnce(new Error('offline'))
    let ok = true
    await act(async () => {
      ok = await t.actions.fetch()
    })
    expect(ok).toBe(false)
    expect(t.actions.error).toBeNull()
  })
})

import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { useWorkspace as UseWorkspace } from './workspace'

/**
 * Exercises `WorkspaceProvider` end to end against the real `MockClient` — sign-in,
 * snapshot load, subscribe, and a handful of dispatched actions round-tripping through
 * `client.mutate` and back through `onOps`. Each test gets a fresh module graph so the
 * mock client (a module-level singleton in `client/index.ts`) does not leak state or the
 * dev-session it persists to `localStorage` between tests.
 */

type Store = ReturnType<typeof UseWorkspace>

async function freshWorkspace() {
  vi.resetModules()
  window.localStorage.clear()
  return import('./workspace')
}

function Probe({
  useWorkspace,
  onReady,
}: {
  useWorkspace: typeof UseWorkspace
  onReady: (store: Store) => void
}) {
  const store = useWorkspace()
  onReady(store)
  return (
    <div>
      <span data-testid="workspace-name">{store.workspace.name}</span>
      <span data-testid="task-count">{store.workspace.tasks.length}</span>
      <span data-testid="current-user">{store.currentUser.name}</span>
    </div>
  )
}

async function bootWorkspace() {
  const { WorkspaceProvider, useWorkspace } = await freshWorkspace()
  let latest: Store | null = null
  render(
    <WorkspaceProvider>
      <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
    </WorkspaceProvider>,
  )
  await waitFor(() => expect(latest).not.toBeNull())
  return {
    get store() {
      return latest as Store
    },
  }
}

describe('WorkspaceProvider', () => {
  afterEach(() => {
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it('shows a loading workspace message before the snapshot resolves', async () => {
    vi.resetModules()
    window.localStorage.clear()
    const { client } = await import('../client')
    vi.spyOn(client, 'snapshot').mockImplementation(() => new Promise(() => {}))
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    render(
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={() => {}} />
      </WorkspaceProvider>,
    )
    expect((await screen.findByRole('status')).textContent).toContain('Loading workspace…')
  })

  it('shows an error and recovers after Retry when snapshot fails', async () => {
    vi.resetModules()
    window.localStorage.clear()
    const { client } = await import('../client')
    vi.spyOn(client, 'snapshot').mockRejectedValueOnce(new Error('snapshot unavailable'))
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    let latest: Store | null = null
    render(
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
      </WorkspaceProvider>,
    )

    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.getByRole('alert').textContent).toContain('snapshot unavailable')
    expect(latest).toBeNull()

    await act(async () => {
      retry.click()
    })
    await waitFor(() => expect(latest).not.toBeNull())
    expect(latest!.workspace.name).not.toBe('')
  })

  it('boots from the mock client and renders real workspace data', async () => {
    const { store } = await bootWorkspace()
    expect(store.workspace.name).not.toBe('')
    expect(store.workspace.tasks.length).toBeGreaterThan(0)
    expect(store.currentUser.name).not.toBe('')
  })

  it('create-task adds a task the client echoes back through onOps', async () => {
    const ctx = await bootWorkspace()
    const before = ctx.store.workspace.tasks.length

    await act(async () => {
      ctx.store.dispatch({ type: 'create-task', title: 'Written by a test' })
      // MockClient broadcasts ops via a 0ms timeout; flush it.
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    await waitFor(() => expect(ctx.store.workspace.tasks.length).toBe(before + 1))
    const created = ctx.store.workspace.tasks.find((t) => t.title === 'Written by a test')
    expect(created).toBeDefined()
    expect(created?.status).toBe('backlog')
    expect(ctx.store.taskId).toBe(created?.id)
  })

  it('send posts a message into the project thread when nothing else is focused', async () => {
    const ctx = await bootWorkspace()
    const before = ctx.store.workspace.projectThread.length

    await act(async () => {
      ctx.store.send('hello from a test')
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    await waitFor(() => expect(ctx.store.workspace.projectThread.length).toBe(before + 1))
    expect(ctx.store.workspace.projectThread.at(-1)?.body).toBe('hello from a test')
  })

  it('distinguishes a loading git tree from an empty git tree', async () => {
    vi.resetModules()
    window.localStorage.clear()
    const { client } = await import('../client')
    let resolveTree!: (node: { name: string; path: string; kind: 'dir'; children: [] }) => void
    vi.spyOn(client.git, 'tree').mockImplementation(
      () => new Promise((resolve) => {
        resolveTree = resolve
      }),
    )
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { Project } = await import('../views/Project')
    let latest: Store | null = null
    render(
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <Project />
      </WorkspaceProvider>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    expect(latest!.gitTree.status).toBe('loading')
    expect(latest!.workspace.tasks.length).toBeGreaterThan(0)
    expect((await screen.findByRole('status')).textContent).toContain('Loading files…')
    expect(screen.queryByRole('button', { name: /src/ })).toBeNull()

    await act(async () => {
      resolveTree({ name: '', path: '', kind: 'dir', children: [] })
    })
    await waitFor(() => expect(latest!.gitTree.status).toBe('ready'))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: /src/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('retries git.tree without snapshot when the tree fails', async () => {
    vi.resetModules()
    window.localStorage.clear()
    const { client } = await import('../client')
    const snapshot = vi.spyOn(client, 'snapshot')
    vi.spyOn(client.git, 'tree').mockRejectedValueOnce(new Error('tree unavailable'))
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { Project } = await import('../views/Project')
    let latest: Store | null = null
    render(
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <Project />
      </WorkspaceProvider>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    expect(latest!.workspace.tasks.length).toBeGreaterThan(0)
    await waitFor(() => expect(latest!.gitTree.status).toBe('error'))
    expect(screen.getByRole('alert').textContent).toContain('tree unavailable')
    expect(screen.queryByRole('button', { name: /src/ })).toBeNull()

    const snapshotCalls = snapshot.mock.calls.length
    await act(async () => {
      screen.getByRole('button', { name: 'Retry' }).click()
    })
    await waitFor(() => expect(latest!.gitTree.status).toBe('ready'))
    expect(snapshot.mock.calls.length).toBe(snapshotCalls)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: /src/ })).toBeTruthy()
  })
})

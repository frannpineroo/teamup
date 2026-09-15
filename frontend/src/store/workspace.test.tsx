import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionStatus, SubscriptionHandlers } from '../client/types'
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

  it('does not treat a loading or failed git file as empty content', async () => {
    vi.resetModules()
    window.localStorage.clear()
    const { client } = await import('../client')
    vi.spyOn(client.git, 'file').mockImplementation(() => new Promise(() => {}))
    vi.spyOn(client.git, 'diff').mockImplementation(() => new Promise(() => {}))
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
    await waitFor(() => expect(latest!.gitTree.status).toBe('ready'))
    expect(screen.getByText('Select a file to inspect it in context. This is not an editor.')).toBeTruthy()

    const path = 'src/payments/payment.service.ts'
    await act(async () => {
      latest!.openFile(path)
    })
    await waitFor(() => expect(latest!.gitFiles[path]?.status).toBe('loading'))
    expect(latest!.workspace.fileContents[path]).toBeUndefined()
    expect((await screen.findByRole('status')).textContent).toContain('Loading file…')
    expect(screen.queryByText('Select a file to inspect it in context. This is not an editor.')).toBeNull()
  })

  it('retries git.file without clobbering other cached paths', async () => {
    vi.resetModules()
    window.localStorage.clear()
    const { client } = await import('../client')
    const fileSpy = vi.spyOn(client.git, 'file')
    const diffSpy = vi.spyOn(client.git, 'diff')
    fileSpy.mockRejectedValueOnce(new Error('file unavailable'))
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
    await waitFor(() => expect(latest!.gitTree.status).toBe('ready'))

    const broken = 'src/payments/payment.service.ts'
    const other = 'src/auth/auth.service.ts'
    await act(async () => {
      latest!.openFile(broken)
    })
    await waitFor(() => expect(latest!.gitFiles[broken]?.status).toBe('error'))
    expect(latest!.workspace.fileContents[broken]).toBeUndefined()
    expect(screen.getByRole('alert').textContent).toContain('file unavailable')

    await act(async () => {
      latest!.openFile(other)
    })
    await waitFor(() => expect(latest!.gitFiles[other]?.status).toBe('ready'))
    expect(latest!.gitFiles[broken]?.status).toBe('error')
    expect(latest!.workspace.fileContents[other]?.content).not.toBe('')
    expect(latest!.workspace.fileContents[broken]).toBeUndefined()

    const fileCalls = fileSpy.mock.calls.length
    const diffCalls = diffSpy.mock.calls.length
    await act(async () => {
      latest!.reloadGitFile(broken)
    })
    await waitFor(() => expect(latest!.gitFiles[broken]?.status).toBe('ready'))
    expect(fileSpy.mock.calls.length).toBe(fileCalls + 1)
    expect(diffSpy.mock.calls.length).toBe(diffCalls + 1)
    expect(latest!.gitFiles[other]?.status).toBe('ready')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(latest!.workspace.fileContents[broken]?.content).not.toBe('')
  })

  it('exposes connection live after subscribe and shows the titlebar chip', async () => {
    vi.resetModules()
    window.localStorage.clear()
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { default: App } = await import('../App')
    let latest: Store | null = null
    render(
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <App />
      </WorkspaceProvider>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    expect(latest!.connection).toBe('live')
    expect(screen.getByTestId('connection').textContent).toBe('Live')
  })

  it('updates the titlebar chip on onStatus without unmounting the workspace', async () => {
    vi.resetModules()
    window.localStorage.clear()
    const { client } = await import('../client')
    const origSubscribe = client.subscribe.bind(client)
    let handlers: SubscriptionHandlers | undefined
    vi.spyOn(client, 'subscribe').mockImplementation((workspaceId, next) => {
      handlers = next
      return origSubscribe(workspaceId, next)
    })
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { default: App } = await import('../App')
    let latest: Store | null = null
    render(
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <App />
      </WorkspaceProvider>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    expect(handlers).toBeDefined()
    const name = latest!.workspace.name
    const taskCount = latest!.workspace.tasks.length
    expect(latest!.connection).toBe('live')

    const labels: [ConnectionStatus, string][] = [
      ['offline', 'Offline'],
      ['connecting', 'Reconnecting'],
      ['error', 'Error'],
      ['syncing', 'Syncing'],
      ['live', 'Live'],
    ]
    for (const [status, label] of labels) {
      await act(async () => {
        handlers!.onStatus(status)
      })
      expect(latest!.connection).toBe(status)
      expect(screen.getByTestId('connection').textContent).toBe(label)
      expect(screen.getByTestId('workspace-name').textContent).toBe(name)
      expect(latest!.workspace.name).toBe(name)
      expect(latest!.workspace.tasks.length).toBe(taskCount)
      expect(screen.queryByText('Loading workspace…')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    }
  })

  // useWorkspace consumers (product): App, Sidebar, ChatTabs, ContextPanel, Overlays,
  // Overview, Chat (+ ChatPane), Tasks, Project, Team, Activity, TaskDetail.
  // Store stays in workspace.tsx — extracting it to types.ts would not help this
  // baseline (no context split yet; that is corte 7.6).
  it('does not re-render Sidebar or Overview when set-chat-draft fires (7.6 inverts the 7.5 baseline)', async () => {
    vi.resetModules()
    window.localStorage.clear()
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { Sidebar } = await import('../components/Sidebar')
    const { Overview } = await import('../views/Overview')
    let latest: Store | null = null
    let sidebarRenders = 0
    let overviewRenders = 0
    // Invoke Sidebar/Overview as functions so their useDomain/useWorkspace subscription
    // lives on this probe. A <Sidebar /> child would re-render on context changes without
    // the wrapper noticing; Profiler onRender also misses that update in this tree. See
    // task-5-review.md for why `Sidebar()` (not `<Sidebar />` + parent counter) is the
    // correct probe shape.
    function CountedSidebar() {
      sidebarRenders += 1
      return Sidebar()
    }
    function CountedOverview() {
      overviewRenders += 1
      return Overview()
    }
    render(
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <CountedSidebar />
        <CountedOverview />
      </WorkspaceProvider>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    expect(screen.getByRole('navigation')).toBeTruthy()
    // Boot publishes the local viewer's presence once (`ui.focus` effect), and MockClient
    // echoes it back through its own 0ms-deferred `emit` (see other tests in this file).
    // Flush that before taking the baseline so it does not land mid-assertion below and
    // get mistaken for a re-render caused by `set-chat-draft`.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    const sidebarRendersAfterBoot = sidebarRenders
    const overviewRendersAfterBoot = overviewRenders
    expect(sidebarRendersAfterBoot).toBeGreaterThan(0)
    expect(overviewRendersAfterBoot).toBeGreaterThan(0)

    const sessionId = latest!.activeChatId || 'baseline-chat'
    await act(() => {
      latest!.dispatch({
        type: 'set-chat-draft',
        sessionId,
        text: 'draft should not re-render Sidebar or Overview',
      })
    })

    // 7.6: Sidebar/Overview read `useDomain()`, which does not carry chatDrafts. The
    // domain context value must not change when only a chat draft changes.
    expect(sidebarRenders).toBe(sidebarRendersAfterBoot)
    expect(overviewRenders).toBe(overviewRendersAfterBoot)
  })
})

import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionStatus, SubscriptionHandlers } from '../client/types'
import { bootWorkspace, freshClient, Probe, type Store } from '../test/boot'
import { at, serverOp, session, snapshotDTO, task, user } from '../test/builders'
import type { FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

/**
 * Exercises `WorkspaceProvider` end to end against an in-memory FakeClient — sign-in,
 * snapshot load, subscribe, and dispatched actions round-tripping through `client.mutate`
 * and back through `onOps`. Each test gets a fresh module graph, so a fresh client.
 */

describe('WorkspaceProvider', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows a loading project message before the snapshot resolves', async () => {
    const client = await freshClient()
    vi.spyOn(client, 'snapshot').mockImplementation(() => new Promise(() => {}))
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={() => {}} />
      </WorkspaceProvider>
      </TestSession>,
    )
    expect((await screen.findByRole('status')).textContent).toContain('Loading project…')
  })

  it('shows an error and recovers after Retry when snapshot fails', async () => {
    const client = await freshClient()
    vi.spyOn(client, 'snapshot').mockRejectedValueOnce(new Error('snapshot unavailable'))
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    let latest: Store | null = null
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
      </WorkspaceProvider>
      </TestSession>,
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

  it('boots from the client snapshot and renders the workspace name', async () => {
    const { store } = await bootWorkspace({ workspace: { ...snapshotDTO().workspace, name: 'Espacio' } })
    expect(store.workspace.name).toBe('Espacio')
    expect(screen.getByTestId('workspace-name').textContent).toBe('Espacio')
    expect(store.workspace.tasks).toEqual([])
  })

  it('create-task adds a task once the client echoes it back through onOps', async () => {
    const ctx = await bootWorkspace()
    await act(async () => {
      ctx.store.dispatch({ type: 'create-task', title: 'Written by a test' })
    })
    const ops = ctx.client.mutated.at(-1)!
    await act(async () => {
      ctx.client.echo(ops)
    })
    await waitFor(() => expect(ctx.store.workspace.tasks.length).toBe(1))
    const created = ctx.store.workspace.tasks[0]
    expect(created.title).toBe('Written by a test')
    expect(created.status).toBe('backlog')
    expect(ctx.store.taskId).toBe(created.id)
  })

  it('an op delivered twice (outbox replay, then server echo) shows one task', async () => {
    const ctx = await bootWorkspace()
    const op = serverOp('task.create', 'task-1', { title: 'Once' }, 1)
    await act(async () => {
      ctx.client.handlers!.onOps([op])
      ctx.client.handlers!.onOps([op])
    })
    expect(ctx.store.workspace.tasks.map((t) => t.id)).toEqual(['task-1'])
  })

  it('distinguishes a loading git tree from an empty git tree', async () => {
    const client = await freshClient()
    let resolveTree!: (node: { name: string; path: string; kind: 'dir'; children: [] }) => void
    vi.spyOn(client.git, 'tree').mockImplementation(
      () => new Promise((resolve) => {
        resolveTree = resolve
      }),
    )
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const [{ RightPanel }, { FileView }] = await Promise.all([import('../shared/components/RightPanel'), import('../views/FileView')])
    const Project = () => (
      <>
        <RightPanel />
        <FileView />
      </>
    )
    let latest: Store | null = null
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <Project />
      </WorkspaceProvider>
      </TestSession>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    expect(latest!.gitTree.status).toBe('loading')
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
    const client = await freshClient()
    const snapshot = vi.spyOn(client, 'snapshot')
    vi.spyOn(client.git, 'tree').mockRejectedValueOnce(new Error('tree unavailable'))
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const [{ RightPanel }, { FileView }] = await Promise.all([import('../shared/components/RightPanel'), import('../views/FileView')])
    const Project = () => (
      <>
        <RightPanel />
        <FileView />
      </>
    )
    let latest: Store | null = null
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <Project />
      </WorkspaceProvider>
      </TestSession>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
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
    const client = await freshClient()
    vi.spyOn(client.git, 'file').mockImplementation(() => new Promise(() => {}))
    vi.spyOn(client.git, 'diff').mockImplementation(() => new Promise(() => {}))
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const [{ RightPanel }, { FileView }] = await Promise.all([import('../shared/components/RightPanel'), import('../views/FileView')])
    const Project = () => (
      <>
        <RightPanel />
        <FileView />
      </>
    )
    let latest: Store | null = null
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <Project />
      </WorkspaceProvider>
      </TestSession>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    await waitFor(() => expect(latest!.gitTree.status).toBe('ready'))

    const path = 'src/payments/payment.service.ts'
    await act(async () => {
      latest!.openFile(path)
    })
    await waitFor(() => expect(latest!.gitFiles[path]?.status).toBe('loading'))
    expect(latest!.workspace.fileContents[path]).toBeUndefined()
    expect((await screen.findByRole('status')).textContent).toContain('Loading file…')
  })

  it('retries git.file without clobbering other cached paths', async () => {
    const client = await freshClient()
    const fileSpy = vi.spyOn(client.git, 'file')
    const diffSpy = vi.spyOn(client.git, 'diff')
    fileSpy.mockRejectedValueOnce(new Error('file unavailable'))
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const [{ RightPanel }, { FileView }] = await Promise.all([import('../shared/components/RightPanel'), import('../views/FileView')])
    const Project = () => (
      <>
        <RightPanel />
        <FileView />
      </>
    )
    let latest: Store | null = null
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <Project />
      </WorkspaceProvider>
      </TestSession>,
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

  it('exposes connection live after subscribe and shows no connection notice', async () => {
    await freshClient()
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const { default: App } = await import('../App')
    let latest: Store | null = null
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <App />
      </WorkspaceProvider>
      </TestSession>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    expect(latest!.connection).toBe('live')
    expect(screen.queryByRole('status', { name: 'Connection' })).toBeNull()
  })

  it('updates the connection notice on onStatus without unmounting the workspace', async () => {
    const client = await freshClient()
    const origSubscribe = client.subscribe.bind(client)
    let handlers: SubscriptionHandlers | undefined
    vi.spyOn(client, 'subscribe').mockImplementation((workspaceId, next) => {
      handlers = next
      return origSubscribe(workspaceId, next)
    })
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const { default: App } = await import('../App')
    let latest: Store | null = null
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <App />
      </WorkspaceProvider>
      </TestSession>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    expect(handlers).toBeDefined()
    const name = latest!.workspace.name
    const taskCount = latest!.workspace.tasks.length
    expect(latest!.connection).toBe('live')

    const labels: [ConnectionStatus, string | null][] = [
      ['offline', 'Offline'],
      ['connecting', 'Reconnecting…'],
      ['error', 'Connection error'],
      ['syncing', 'Syncing…'],
      ['live', null],
    ]
    for (const [status, label] of labels) {
      await act(async () => {
        handlers!.onStatus(status)
      })
      expect(latest!.connection).toBe(status)
      expect(screen.queryByRole('status', { name: 'Connection' })?.textContent ?? null).toBe(label)
      expect(screen.getByTestId('workspace-name').textContent).toBe(name)
      expect(latest!.workspace.name).toBe(name)
      expect(latest!.workspace.tasks.length).toBe(taskCount)
      expect(screen.queryByText('Loading workspace…')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    }
  })

  // useWorkspace consumers (product): App, Sidebar, RightPanel, Overlays,
  // Overview, Tasks, Team, TaskDetail, FileView.
  // Store stays in workspace.tsx — extracting it to types.ts would not help this
  // baseline (no context split yet; that is corte 7.6).
  it('does not re-render Sidebar or Overview when set-chat-draft fires (7.6 inverts the 7.5 baseline)', async () => {
    await freshClient()
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const { Sidebar } = await import('../shared/components/Sidebar')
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
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <CountedSidebar />
        <CountedOverview />
      </WorkspaceProvider>
      </TestSession>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    expect(document.querySelector('aside.sidebar')).not.toBeNull()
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

    const sessionId = 'user-2'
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

  // 7.7: chatDrafts/askDraft/composerFocus move off UiContext into ComposerContext.
  // Overview (useDomain() only) and Tasks (useDomain()+useUi()) must not carry that
  // dependency at all -- same probe shape as the 7.6 Sidebar/Overview test above.
  it('does not re-render Overview or Tasks when set-chat-draft fires', async () => {
    await freshClient()
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const { Overview } = await import('../views/Overview')
    const { Tasks } = await import('../views/Tasks')
    let latest: Store | null = null
    let activityRenders = 0
    let tasksRenders = 0
    function CountedActivity() {
      activityRenders += 1
      return Overview()
    }
    function CountedTasks() {
      tasksRenders += 1
      return Tasks()
    }
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <CountedActivity />
        <CountedTasks />
      </WorkspaceProvider>
      </TestSession>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    // Same boot-presence flush as the 7.6 test above -- see that test's comment.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    const activityRendersAfterBoot = activityRenders
    const tasksRendersAfterBoot = tasksRenders
    expect(activityRendersAfterBoot).toBeGreaterThan(0)
    expect(tasksRendersAfterBoot).toBeGreaterThan(0)

    const sessionId = 'user-2'
    await act(() => {
      latest!.dispatch({
        type: 'set-chat-draft',
        sessionId,
        text: 'draft should not re-render Activity or Tasks',
      })
    })

    expect(activityRenders).toBe(activityRendersAfterBoot)
    expect(tasksRenders).toBe(tasksRendersAfterBoot)
  })

  // 7.7: two drafts must be mutually isolated -- a single ComposerContext value holding
  // the whole `chatDrafts` map would not be enough (ruling 7), so this exercises the
  // per-key subscription (`useChatDraft`) directly. `CountedSessionB` is mounted (via
  // `rerender`) after boot, so its own render count is not polluted by boot renders.
  it('does not re-render session B composer when session A draft changes (7.7)', async () => {
    await freshClient()
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const { useChatDraft } = await import('./composer')
    let latest: Store | null = null
    let sessionBRenders = 0
    function CountedSessionB({ sessionId }: { sessionId: string }) {
      sessionBRenders += 1
      useChatDraft(sessionId)
      return null
    }
    const { rerender } = render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
      </WorkspaceProvider>
      </TestSession>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    // Drafts are keyed by the teammate a message goes to (8.3).
    const sessionA = 'user-2'
    const sessionB = 'user-3'

    rerender(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <CountedSessionB sessionId={sessionB} />
      </WorkspaceProvider>
      </TestSession>,
    )
    const sessionBRendersAfterMount = sessionBRenders
    expect(sessionBRendersAfterMount).toBeGreaterThan(0)

    await act(() => {
      latest!.dispatch({
        type: 'set-chat-draft',
        sessionId: sessionA,
        text: 'session A draft should not reach session B',
      })
    })

    expect(sessionBRenders).toBe(sessionBRendersAfterMount)
  })

  // 7.8: App must not subscribe to ComposerContext. `useWorkspace()` merges composer +
  // domain, so a keystroke used to re-invoke App and mint new view hosts. Probe the real App default export the same way
  // 7.6 probes Sidebar: call App() so its hooks live on this counted wrapper.
  it('does not re-render App when set-chat-draft fires (7.8)', async () => {
    await freshClient()
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const { default: App } = await import('../App')
    let latest: Store | null = null
    let appRenders = 0
    function CountedApp() {
      appRenders += 1
      return App()
    }
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <CountedApp />
      </WorkspaceProvider>
      </TestSession>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    const appRendersAfterBoot = appRenders
    expect(appRendersAfterBoot).toBeGreaterThan(0)

    const sessionId = 'user-2'
    await act(() => {
      latest!.dispatch({
        type: 'set-chat-draft',
        sessionId,
        text: 'draft should not re-render App',
      })
    })

    expect(appRenders).toBe(appRendersAfterBoot)
  })

  // 7.7/7.8: presence rebuilds DomainContext and re-invokes App and Team (both read the
  // domain). Team's one-to-one composer is memoized with primitive props and reads only
  // `useUi()` plus its own draft, so a presence tick must not re-render it. Exercise the real
  // App tree with the teammate open in Team.
  it('does not re-render the Team composer when presence publishes with App as parent (7.8)', async () => {
    ;(await freshClient()).snapshotValue = snapshotDTO({ users: [user('user-1'), user('user-2')] })
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const { default: App } = await import('../App')
    const { directComposerRenderCount } = await import('../views/Team')
    const client = (await import('../client')).client as unknown as FakeClient
    let latest: Store | null = null
    let appRenders = 0
    function CountedApp() {
      appRenders += 1
      return App()
    }
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={(s) => { latest = s }} />
        <CountedApp />
      </WorkspaceProvider>
      </TestSession>,
    )

    await waitFor(() => expect(latest).not.toBeNull())
    await act(() => {
      latest!.openMember('user-2')
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    const composerAfterOpen = directComposerRenderCount.current
    expect(composerAfterOpen).toBeGreaterThan(0)

    // A teammate's presence changes: DomainContext rebuilds, App and Team re-render.
    const appRendersBefore = appRenders
    await act(async () => {
      client.handlers!.onPresence([
        { workspaceId: 'ws-1', actorId: 'user-2', actorKind: 'user', state: 'active', activity: 'Testing', updatedAt: at },
      ])
    })
    expect(appRenders).toBeGreaterThan(appRendersBefore)
    expect(directComposerRenderCount.current).toBe(composerAfterOpen)
  })
})

describe('a project missing from the session', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('calls onLost, or says there is no project without it', async () => {
    const client = await freshClient()
    client.sessionValue = { ...client.sessionValue!, workspaces: [] }
    const { WorkspaceProvider, useWorkspace } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const onLost = vi.fn()
    const first = render(
      <TestSession>
      <WorkspaceProvider workspaceId="ws-9" onLost={onLost}>
        <Probe useWorkspace={useWorkspace} onReady={() => {}} />
      </WorkspaceProvider>
      </TestSession>,
    )
    await waitFor(() => expect(onLost).toHaveBeenCalled())
    first.unmount()
    render(
      <TestSession>
      <WorkspaceProvider>
        <Probe useWorkspace={useWorkspace} onReady={() => {}} />
      </WorkspaceProvider>
      </TestSession>,
    )
    expect((await screen.findByRole('alert')).textContent).toContain('No project available')
  })
})

describe('working presence', () => {
  it('publishes working while a task tab lives, then falls back', async () => {
    const { client } = await bootWorkspace({ tasks: [task('task-12', { seq: 12 })] })
    const { terminal } = await import('./terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }))
    expect(client.presence.at(-1)).toMatchObject({ state: 'working', currentTaskId: 'task-12', activity: 'Working on #12 with Claude Code' })
    act(() => terminal.exited(terminal.getState().tabs.at(-1)!.id))
    expect(client.presence.at(-1)).toMatchObject({ state: 'active' })
  })

  it('naming or renaming a task tab stays local: presence keeps the bridge title', async () => {
    const { client } = await bootWorkspace({ tasks: [task('task-12', { seq: 12 })] })
    const { terminal } = await import('./terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }, 'Fix login'))
    act(() => terminal.rename(terminal.getState().tabs.at(-1)!.id, 'my secret name'))
    expect(client.presence.at(-1)).toMatchObject({ currentTaskId: 'task-12', activity: 'Working on #12 with Claude Code' })
  })

  it('the newest live task tab wins; a shell tab names no CLI', async () => {
    const { client } = await bootWorkspace({ tasks: [task('task-1', { seq: 1 }), task('task-2', { seq: 2 })] })
    const { terminal } = await import('./terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-1', seq: 1 }))
    await act(() => terminal.openTab('', 80, 24, { id: 'task-2', seq: 2 }))
    expect(client.presence.at(-1)).toMatchObject({ currentTaskId: 'task-2', activity: 'Working on #2' })
    await act(() => terminal.closeSession(terminal.getState().tabs.at(-1)!.id))
    expect(client.presence.at(-1)).toMatchObject({ currentTaskId: 'task-1', activity: 'Working on #1 with Claude Code' })
  })

  it('a tab whose task is gone does not count', async () => {
    const { client } = await bootWorkspace({ tasks: [] })
    const { terminal } = await import('./terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-gone', seq: 9 }))
    expect(client.presence.at(-1)).toMatchObject({ state: 'active' })
  })

  it('plain tabs do not change presence', async () => {
    const { client } = await bootWorkspace({ tasks: [task('task-1')] })
    const { terminal } = await import('./terminal')
    // The boot publishes presence on its own; measure after it, not during it.
    await waitFor(() => expect(client.presence.length).toBeGreaterThan(0))
    const before = client.presence.length
    await act(() => terminal.openTab('claude', 80, 24))
    expect(client.presence.length).toBe(before)
  })
})

describe('losing access', () => {
  it('calls onLost when the snapshot is forbidden', async () => {
    const client = await freshClient()
    client.snapshot = async () => {
      throw Object.assign(new Error('not a member of this workspace'), { code: 'forbidden' })
    }
    const { WorkspaceProvider } = await import('./workspace')
    const { TestSession } = await import('../test/testSession')
    const onLost = vi.fn()
    render(
      <TestSession>
      <WorkspaceProvider workspaceId="ws-1" onLost={onLost}>
        <span />
      </WorkspaceProvider>
      </TestSession>,
    )
    await waitFor(() => expect(onLost).toHaveBeenCalled())
  })
})

describe('access ending while the project is open', () => {
  it('calls onLost when access is revoked or a resync snapshot is gone', async () => {
    const client = await freshClient()
    const { WorkspaceProvider } = await import('./workspace')
    const onLost = vi.fn()
    render(
      <WorkspaceProvider workspaceId="ws-1" onLost={onLost}>
        <span />
      </WorkspaceProvider>,
    )
    await waitFor(() => expect(client.handlers).not.toBeNull())
    act(() => client.handlers!.onRevoked?.())
    expect(onLost).toHaveBeenCalledTimes(1)
    client.snapshot = async () => {
      throw Object.assign(new Error('gone'), { code: 'not_found' })
    }
    act(() => client.handlers!.onResync())
    await waitFor(() => expect(onLost).toHaveBeenCalledTimes(2))
  })
})

describe('role changes while the project is open', () => {
  it('a resync re-reads the project role', async () => {
    const booted = await bootWorkspace({}, undefined, { role: 'admin' })
    expect(booted.store.workspaceRole).toBe('admin')
    booted.client.sessionValue = session('user-1', 'member')
    act(() => booted.client.handlers!.onResync())
    await waitFor(() => expect(booted.store.workspaceRole).toBe('member'))
  })
})

describe('git reads that overlap', () => {
  it('an older answer does not overwrite a newer one', async () => {
    const client = await freshClient()
    const booted = await bootWorkspace({}, undefined, { client })
    await act(async () => {})
    const folders: ((f: { path: string; state: 'linked'; branch: string }) => void)[] = []
    client.git.folder.mockImplementation(() => new Promise((r) => folders.push(r)))
    const statuses: ((s: { staged: string[]; unstaged: string[]; untracked: string[]; changes: { path: string; kind: string }[] }) => void)[] = []
    client.git.status.mockImplementation(() => new Promise((r) => statuses.push(r as never)) as never)
    act(() => booted.store.reloadGit())
    act(() => booted.store.reloadGit())
    await act(async () => folders[1]({ path: '/new', state: 'linked', branch: 'new' }))
    await act(async () => folders[0]({ path: '/old', state: 'linked', branch: 'old' }))
    expect((booted.store.gitFolder as { folder?: { branch: string } }).folder?.branch).toBe('new')
    expect(statuses).toHaveLength(1)
  })
})

describe('presence worktrees', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('publishes the worktrees, and again when a tab opens in one', async () => {
    const client = await freshClient()
    client.worktrees.stored = [
      { path: '/r', name: 'main', branch: 'main', head: 's', main: true },
      { path: '/w/a', name: 'Login', branch: 'task-1-login', head: 's', main: false, taskId: 'task-1' },
    ]
    const spy = vi.spyOn(client, 'publishPresence')
    await bootWorkspace({ tasks: [task('task-1')] }, undefined, { client })
    await waitFor(() =>
      expect(spy.mock.lastCall?.[1].worktrees).toEqual([{ name: 'Login', branch: 'task-1-login', taskId: 'task-1', working: false, waiting: false }]),
    )
    const { terminal } = await import('./terminal')
    await act(() => terminal.openTab('claude', 80, 24, undefined, undefined, '/w/a'))
    await waitFor(() =>
      expect(spy.mock.lastCall?.[1].worktrees).toEqual([{ name: 'Login', branch: 'task-1-login', taskId: 'task-1', working: true, waiting: false }]),
    )
    terminal.closeAll()
  })
})


it('the selected worktree decides the git context, with or without tabs', async () => {
  const client = await freshClient()
  client.worktrees.stored = [
    { path: '/repo', name: 'main', branch: 'main', head: 's', main: true },
    { path: '/w/a', name: 'a', branch: 'a', head: 's', main: false },
  ]
  await bootWorkspace({}, undefined, { client })
  const { terminal } = await import('./terminal')
  await waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/repo'))
  act(() => terminal.selectWorktree('/w/a'))
  await waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/w/a'))
  expect(terminal.getState().tabs).toEqual([])
  await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/repo'))
  await waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/repo'))
  act(() => terminal.selectWorktree('/w/a'))
  await waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/w/a'))
})

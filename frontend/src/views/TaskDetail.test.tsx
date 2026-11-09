import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SnapshotDTO } from '../client/types'
import { bootWorkspace, freshClient } from '../test/boot'
import { pullRequest, task, thread, user } from '../test/builders'
import type { FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function openDetail(overrides: Partial<SnapshotDTO> = {}, client?: FakeClient) {
  const booted = await bootWorkspace(
    { tasks: [task('task-12', { seq: 12, title: 'Login' })], ...overrides },
    async () => {
      const { Tasks } = await import('./Tasks')
      return <Tasks />
    },
    { client },
  )
  await act(() => booted.store.dispatch({ type: 'open-task', id: 'task-12' }))
  return booted
}

const working = (actorId: string, activity: string) => ({
  workspaceId: 'ws-1', actorId, actorKind: 'user' as const, state: 'working' as const, activity,
  currentTaskId: 'task-12', updatedAt: '2026-10-01T00:00:00Z',
})

describe('TaskDetail assignments', () => {
  it('opening an assigned task sees it', async () => {
    const client = await freshClient()
    client.assignments.stored = [
      { workspaceId: 'ws-1', workspaceName: 'W', taskId: 'task-12', taskTitle: '', actorId: 'user-2', actorName: '', opSeq: 1, at: '2026-11-02T12:00:00Z' },
    ]
    const { assignments, unseenInWorkspace } = await import('../store/assignments')
    await assignments.load()
    expect(unseenInWorkspace('ws-1').size).toBe(1)
    await openDetail({}, client)
    await vi.waitFor(() => expect(unseenInWorkspace('ws-1').size).toBe(0))
    expect(client.assignments.see).toHaveBeenCalledWith('ws-1', 'task-12')
  })
})

describe('TaskDetail working', () => {
  afterEach(async () => {
    const { resetTerminalStore } = await import('../store/terminal')
    resetTerminalStore()
  })

  it('Work on this opens a tab for the task with the picked CLI', async () => {
    const { client } = await openDetail()
    fireEvent.click(await screen.findByRole('button', { name: 'Work on this' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Claude Code' }))
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenLastCalledWith('', 'claude', 80, 24, expect.objectContaining({ id: 'task-12', seq: 12 })))
    const { terminal } = await import('../store/terminal')
    await vi.waitFor(() => expect(terminal.getState().tabs.at(-1)).toMatchObject({ name: 'Login', named: false }))
  })

  it('is hidden when the terminal is not supported', async () => {
    const client = await freshClient()
    client.terminal.supported.mockResolvedValue(false)
    await openDetail({}, client)
    await act(async () => {})
    expect(screen.getByLabelText('Task title')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Work on this' })).toBeNull()
  })

  it('lists who is working on this task', async () => {
    const { client } = await openDetail({ users: [user('user-1', 'Fran'), user('user-2', 'Ana'), user('user-3', 'Leo')] })
    act(() => client.handlers?.onPresence([working('user-2', 'Working on #12 with Claude Code'), working('user-3', 'Working on #12')]))
    expect(await screen.findByText('Ana is working on this with Claude Code')).toBeTruthy()
    expect(screen.getByText('Leo is working on this')).toBeTruthy()
  })

  it('hides the row when nobody works on it', async () => {
    await openDetail()
    expect(screen.queryByText(/is working on this/)).toBeNull()
  })
})

async function pick(name = 'Claude Code') {
  fireEvent.click(await screen.findByRole('button', { name: 'Work on this' }))
  fireEvent.click(await screen.findByRole('menuitem', { name }))
}

const primary = { path: '/repo', name: 'main', branch: 'main', head: 's', main: true }

/** A project with a clone, so Work on this uses worktrees. */
async function linkedDetail(overrides: Partial<SnapshotDTO> = {}) {
  const client = await freshClient()
  client.worktrees.stored = [primary]
  const booted = await openDetail(overrides, client)
  return { ...booted, client }
}

const opsOf = (client: FakeClient) => client.mutated.flat().map((o) => [o.op, o.payload])

describe('Work on this in a worktree', () => {
  afterEach(async () => {
    const { resetTerminalStore } = await import('../store/terminal')
    resetTerminalStore()
  })

  it('creates a worktree on the task branch and opens the agent there, without touching the primary', async () => {
    const { client } = await linkedDetail()
    client.mutated = []
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.worktrees.create).toHaveBeenCalledWith({ name: 'task-12-login', branch: 'task-12-login', taskId: 'task-12' })
    expect(client.git.checkout).not.toHaveBeenCalled()
    expect(client.git.createBranch).not.toHaveBeenCalled()
    expect(client.mutated.flat()).toContainEqual(expect.objectContaining({ op: 'task.update', entityId: 'task-12', payload: { branch: 'task-12-login' } }))
    const [, , , , opened, where] = client.terminal.open.mock.lastCall!
    expect(where).toBe('/repo.worktrees/task-12-login')
    expect(opened).toMatchObject({ id: 'task-12', seq: 12 })
    expect(opened!.prompt).toContain('# Task #12: Login')
    expect(opened!.prompt).toContain('Branch: task-12-login')
  })

  it('uses the branch the task already has and does not save it again', async () => {
    const { client } = await linkedDetail({ tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'feat/login' })] })
    client.mutated = []
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.worktrees.create).toHaveBeenCalledWith({ name: 'feat/login', branch: 'feat/login', taskId: 'task-12' })
    expect(opsOf(client)).not.toContainEqual(['task.update', { branch: 'feat/login' }])
  })

  it('claims: assigns me and moves backlog to in progress', async () => {
    const { client } = await linkedDetail()
    client.mutated = []
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(opsOf(client)).toContainEqual(['task.assign', { actorId: 'user-1', actorKind: 'user' }])
    expect(opsOf(client)).toContainEqual(['task.update', { status: 'in_progress' }])
  })

  it('claiming again sends nothing: already assigned, and not in backlog', async () => {
    const { client } = await linkedDetail({
      tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'b', status: 'review' })],
      taskAssignees: [{ taskId: 'task-12', actorId: 'user-1', actorKind: 'user' }],
    })
    client.mutated = []
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.mutated.flat()).toEqual([])
  })

  it('claiming does not leave the view it was started from', async () => {
    const { client, store } = await linkedDetail()
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(store.view).toBe('tasks')
  })

  it('an existing worktree of mine opens a new tab with the prompt, and creates nothing', async () => {
    const client = await freshClient()
    client.worktrees.stored = [primary, { path: '/w/12', name: 'mine', branch: 'other-branch', head: 's', main: false, taskId: 'task-12' }]
    await openDetail({ tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'other-branch' })] }, client)
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }, undefined, '/w/12'))
    client.terminal.open.mockClear()
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalledTimes(1))
    expect(client.worktrees.create).not.toHaveBeenCalled()
    const [, , , , opened, where] = client.terminal.open.mock.lastCall!
    expect(where).toBe('/w/12')
    expect(opened!.prompt).toContain('Branch: other-branch')
  })

  it('a branch already on the primary uses the primary', async () => {
    const client = await freshClient()
    client.worktrees.stored = [{ ...primary, branch: 'feat/login' }]
    await openDetail({ tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'feat/login' })] }, client)
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.terminal.open.mock.lastCall![5]).toBe('/repo')
    expect(client.worktrees.create).not.toHaveBeenCalled()
    expect(client.worktrees.link).not.toHaveBeenCalled()
    expect(client.git.checkout).not.toHaveBeenCalled()
  })

  it('a branch on a loose worktree links it and uses it, saving the branch on the task', async () => {
    const client = await freshClient()
    client.worktrees.stored = [primary, { path: '/w/l', name: 'loose', branch: 'task-12-login', head: 's', main: false }]
    await openDetail({}, client)
    client.mutated = []
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.worktrees.link).toHaveBeenCalledWith('/w/l', 'task-12')
    expect(client.terminal.open.mock.lastCall![5]).toBe('/w/l')
    expect(opsOf(client)).toContainEqual(['task.update', { branch: 'task-12-login' }])
  })

  describe('when a teammate has a worktree for the task', () => {
    const teammate = {
      workspaceId: 'ws-1',
      actorId: 'user-2',
      actorKind: 'user' as const,
      state: 'active' as const,
      activity: '',
      updatedAt: '2026-11-02T00:00:00Z',
      worktrees: [{ name: 'task-12-login', branch: 'task-12-login', taskId: 'task-12', working: true }],
    }
    const warned = async () => {
      const booted = await linkedDetail({
        tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'task-12-login' })],
        users: [user('user-1', 'Fran'), user('user-2', 'Ana')],
      })
      act(() => booted.client.handlers?.onPresence([teammate]))
      booted.client.mutated = []
      await pick()
      await screen.findByRole('dialog')
      return booted
    }

    it('warns with the exact text and creates nothing yet', async () => {
      const { client } = await warned()
      expect(screen.getByText('Ana is already working on #12 in a worktree (task-12-login). You can go ahead; you will join as an assignee.')).toBeTruthy()
      expect(client.worktrees.create).not.toHaveBeenCalled()
      expect(client.mutated.flat()).toEqual([])
    })

    it('Cancel creates nothing and claims nothing', async () => {
      const { client } = await warned()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(client.worktrees.create).not.toHaveBeenCalled()
      expect(client.mutated.flat()).toEqual([])
    })

    it('Create my worktree uses the same branch and adds me as an assignee', async () => {
      const { client } = await warned()
      fireEvent.click(screen.getByRole('button', { name: 'Create my worktree' }))
      await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
      expect(client.worktrees.create).toHaveBeenCalledWith({ name: 'task-12-login', branch: 'task-12-login', taskId: 'task-12' })
      expect(opsOf(client)).toContainEqual(['task.assign', { actorId: 'user-1', actorKind: 'user' }])
    })
  })

  it('without a clone it claims and opens with the prompt and no branch', async () => {
    const { client } = await openDetail()
    client.mutated = []
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.worktrees.create).not.toHaveBeenCalled()
    expect(client.terminal.open.mock.lastCall![4]!.prompt).not.toContain('Branch:')
    expect(client.terminal.open.mock.lastCall!.length).toBe(5)
    expect(opsOf(client)).toContainEqual(['task.update', { status: 'in_progress' }])
  })

  it('a failed create shows the error, opens nothing, offers no way to open elsewhere, and Retry tries again', async () => {
    const { client } = await linkedDetail()
    client.worktrees.create.mockRejectedValueOnce(new Error('could not create directory'))
    client.mutated = []
    await pick()
    expect(await screen.findByText('could not create directory')).toBeTruthy()
    expect(client.terminal.open).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Open anyway' })).toBeNull()
    expect(opsOf(client)).not.toContainEqual(['task.update', { status: 'in_progress' }])
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(screen.queryByText('could not create directory')).toBeNull()
  })

  it('when the worktrees cannot be read it opens nothing and claims nothing', async () => {
    const { client } = await linkedDetail()
    client.worktrees.list.mockRejectedValueOnce(new Error('git timed out'))
    client.mutated = []
    await pick()
    expect(await screen.findByText('git timed out')).toBeTruthy()
    expect(client.terminal.open).not.toHaveBeenCalled()
    expect(client.mutated.flat()).toEqual([])
  })

  it('a branch in a worktree linked to another task is an error, not a shared folder', async () => {
    const client = await freshClient()
    client.worktrees.stored = [primary, { path: '/w/a', name: 'Pagos', branch: 'shared', head: 's', main: false, taskId: 'task-13' }]
    await openDetail({ tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'shared' }), task('task-13', { seq: 13, title: 'Pagos' })] }, client)
    client.mutated = []
    await pick()
    expect(await screen.findByText('shared is already in Pagos, the worktree of #13.')).toBeTruthy()
    expect(client.terminal.open).not.toHaveBeenCalled()
    expect(client.mutated.flat()).toEqual([])
  })

  it('Cancel clears the error without opening', async () => {
    const { client } = await linkedDetail()
    client.worktrees.create.mockRejectedValueOnce(new Error('nope'))
    await pick()
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('nope')).toBeNull()
    expect(client.terminal.open).not.toHaveBeenCalled()
  })

  it('shows Preparing… and opens a single tab on a double pick', async () => {
    const client = await freshClient()
    client.worktrees.stored = [primary]
    let release!: () => void
    const made = { path: '/w/n', name: 'n', branch: 'n', head: 's', main: false }
    client.worktrees.create.mockImplementation(() => new Promise((r) => { release = () => r(made) }))
    await openDetail({}, client)
    await pick()
    const busy = await screen.findByRole('button', { name: 'Preparing…' })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    await vi.waitFor(() => expect(client.worktrees.create).toHaveBeenCalled())
    await act(async () => release())
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalledTimes(1))
    expect(client.worktrees.create).toHaveBeenCalledTimes(1)
  })

  it('an error on one task does not follow to another task', async () => {
    const client = await freshClient()
    client.worktrees.stored = [primary]
    client.worktrees.create.mockRejectedValue(new Error('conflict on A'))
    const { store } = await openDetail({ tasks: [task('task-12', { seq: 12, title: 'Login' }), task('task-13', { seq: 13, title: 'Other' })] }, client)
    await pick()
    expect(await screen.findByText('conflict on A')).toBeTruthy()
    await act(() => store.dispatch({ type: 'open-task', id: 'task-13' }))
    expect(screen.queryByText('conflict on A')).toBeNull()
  })
})

describe('the git context', () => {
  async function contextDetail() {
    const client = await freshClient()
    client.worktrees.stored = [primary, ...['a', 'b', 'c', 'gone'].map((name) => ({ ...primary, path: `/w/${name}`, name, main: false }))]
    client.git.folder.mockResolvedValue({ path: '/repo', state: 'linked', branch: 'main' })
    const booted = await openDetail({}, client)
    await vi.waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/repo'))
    return booted
  }

  afterEach(async () => {
    const { resetTerminalStore } = await import('../store/terminal')
    resetTerminalStore()
  })

  it('follows the active tab, and reloads git when it changes', async () => {
    const { client } = await contextDetail()
    const { terminal } = await import('../store/terminal')
    expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/repo')
    await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/a'))
    await vi.waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/w/a'))
    const reads = client.git.status.mock.calls.length
    await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/repo'))
    await vi.waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/repo'))
    await vi.waitFor(() => expect(client.git.status.mock.calls.length).toBeGreaterThan(reads))
    act(() => terminal.select('term-1'))
    await vi.waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/w/a'))
  })

  it('selects one at a time and ends on the last, skipping the ones in between', async () => {
    const { client } = await contextDetail()
    const { terminal } = await import('../store/terminal')
    await act(async () => {
      await terminal.openTab('', 80, 24, undefined, undefined, '/w/a')
      await terminal.openTab('', 80, 24, undefined, undefined, '/w/b')
      await terminal.openTab('', 80, 24, undefined, undefined, '/w/c')
    })
    await vi.waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/w/c'))
    client.worktrees.select.mockClear()
    const finish: (() => void)[] = []
    client.worktrees.select.mockImplementation(() => new Promise<void>((r) => finish.push(r)))
    act(() => terminal.select('term-1'))
    await vi.waitFor(() => expect(client.worktrees.select).toHaveBeenCalledTimes(1))
    act(() => terminal.select('term-2'))
    act(() => terminal.select('term-3'))
    await act(async () => finish[0]())
    await vi.waitFor(() => expect(client.worktrees.select).toHaveBeenCalledTimes(2))
    expect(client.worktrees.select.mock.calls.map((c) => c[1])).toEqual(['/w/a', '/w/c'])
    await act(async () => finish[1]())
  })

  it('a worktree that cannot be selected falls back to the clone', async () => {
    const { client } = await contextDetail()
    const { terminal } = await import('../store/terminal')
    client.worktrees.select.mockRejectedValueOnce(new Error('gone'))
    await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/gone'))
    await vi.waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', ''))
  })

  it('a file read under one worktree is read again under another', async () => {
    const { client, store } = await contextDetail()
    const { terminal } = await import('../store/terminal')
    await act(() => store.openFile('README.md'))
    await vi.waitFor(() => expect(client.git.file).toHaveBeenCalledTimes(1))
    await act(() => store.closeFile())
    await act(() => terminal.openTab('', 80, 24, undefined, undefined, '/w/a'))
    await vi.waitFor(() => expect(client.worktrees.select).toHaveBeenLastCalledWith('ws-1', '/w/a'))
    client.git.file.mockClear()
    await act(() => store.openFile('README.md'))
    await vi.waitFor(() => expect(client.git.file).toHaveBeenCalledWith('README.md'))
  })

  it('linking a folder reads the worktrees again', async () => {
    const { client, store } = await openDetail()
    client.worktrees.stored = [primary]
    client.worktrees.list.mockClear()
    await act(() => store.linkFolder('/repo'))
    expect(client.worktrees.list).toHaveBeenCalled()
  })
})

describe('TaskDetail conversation (fase 12)', () => {
  it('the first message creates the task thread with it', async () => {
    const { client } = await openDetail()
    const box = within(screen.getByRole('region', { name: 'Conversation' })).getByRole('textbox', { name: 'Message' })
    fireEvent.change(box, { target: { value: 'hola' } })
    fireEvent.click(within(screen.getByRole('region', { name: 'Conversation' })).getByRole('button', { name: 'Send' }))
    expect(client.mutated.at(-1)!.map((o) => o.op)).toEqual(['thread.create', 'message.create'])
  })

  it('an anchored message links to the PR', async () => {
    const booted = await openDetail({
      threads: [{ ...thread('thread-task-task-12', 'task'), subjectId: 'task-12', visibility: 'team' }],
      messages: [{ id: 'm1', threadId: 'thread-task-task-12', authorId: 'user-1', authorKind: 'user', body: 'why?', createdAt: '2026-01-01T00:00:00Z', anchor: { filePath: 'src/a.ts', line: 3, side: 'new', commitSha: 'a'.repeat(40) } }],
      pullRequests: [pullRequest('pr-1', { taskId: 'task-12' })],
    })
    fireEvent.click(await screen.findByRole('button', { name: 'src/a.ts:3' }))
    expect(booted.store.focus).toEqual({ type: 'pr', number: 1 })
  })
})

describe('Work on this with the review (fase 12)', () => {
  afterEach(async () => {
    const { resetTerminalStore } = await import('../store/terminal')
    resetTerminalStore()
  })

  it('the prompt carries the open PR review and the line of each anchored message', async () => {
    const { client } = await openDetail({
      tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'feat' })],
      threads: [{ ...thread('thread-task-task-12', 'task'), subjectId: 'task-12', visibility: 'team' }],
      messages: [{ id: 'm1', threadId: 'thread-task-task-12', authorId: 'user-1', authorKind: 'user', body: 'why?', createdAt: '2026-01-01T00:00:00Z', anchor: { filePath: 'src/a.ts', line: 3, side: 'new', commitSha: 'a'.repeat(40) } }],
      pullRequests: [pullRequest('pr-1', { taskId: 'task-12' })],
    })
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    const [, , , , opened] = client.terminal.open.mock.lastCall!
    expect(opened!.prompt).toContain('## Review (PR #1, feat → main)')
    expect(opened!.prompt).toContain('src/a.ts:3 — ')
  })
})


it('keeps work beside the compact statuses and sizes the editable description', async () => {
  await openDetail()
  expect(screen.getByRole('textbox', { name: 'Task title' }).classList.contains('task-title-input')).toBe(true)
  const work = await screen.findByRole('button', { name: 'Work on this' })
  expect(work.closest('.task-head-actions')?.querySelector('.task-statuses')).toBeTruthy()
  const description = screen.getByRole('textbox', { name: 'Description' }) as HTMLTextAreaElement
  Object.defineProperty(description, 'scrollHeight', { configurable: true, value: 140 })
  fireEvent.input(description, { target: { value: 'Long description' } })
  expect(description.style.height).toBe('140px')
})

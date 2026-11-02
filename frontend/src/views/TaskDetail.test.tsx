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
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenLastCalledWith('claude', 80, 24, expect.objectContaining({ id: 'task-12', seq: 12 })))
    const { terminal } = await import('../store/terminal')
    await vi.waitFor(() => expect(terminal.getState().tabs.at(-1)?.name).toBe('Login'))
  })

  it('with a live tab it focuses it instead of opening another', async () => {
    const { client } = await openDetail()
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }))
    client.terminal.open.mockClear()
    const reveal = terminal.getState().reveal
    fireEvent.click(await screen.findByRole('button', { name: 'Work on this' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(client.terminal.open).not.toHaveBeenCalled()
    expect(terminal.getState().reveal).toBe(reveal + 1)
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

describe('Work on this with task context (fase 11)', () => {
  afterEach(async () => {
    const { resetTerminalStore } = await import('../store/terminal')
    resetTerminalStore()
  })

  it('creates the task branch, saves it and opens the CLI with the prompt', async () => {
    const { client } = await openDetail()
    client.mutated = []
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.git.createBranch).toHaveBeenCalledWith('task-12-login')
    expect(client.mutated.flat()).toContainEqual(expect.objectContaining({ op: 'task.update', entityId: 'task-12', payload: { branch: 'task-12-login' } }))
    const [, , , task] = client.terminal.open.mock.lastCall!
    expect(task).toMatchObject({ id: 'task-12', seq: 12 })
    expect(task!.prompt).toContain('# Task #12: Login')
    expect(task!.prompt).toContain('Branch: task-12-login')
  })

  it('checks out the branch the task already has', async () => {
    const { client } = await openDetail({ tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'feat/login' })] })
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.git.checkout).toHaveBeenCalledWith('feat/login')
    expect(client.git.createBranch).not.toHaveBeenCalled()
  })

  it('reuses a local branch with the task name instead of creating it', async () => {
    const client = await freshClient()
    client.git.branches.mockResolvedValue(['main', 'task-12-login'])
    await openDetail({}, client)
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.git.checkout).toHaveBeenCalledWith('task-12-login')
    expect(client.git.createBranch).not.toHaveBeenCalled()
    expect(client.mutated.flat()).toContainEqual(expect.objectContaining({ op: 'task.update', payload: { branch: 'task-12-login' } }))
  })

  it('does not touch git when already on the task branch', async () => {
    const client = await freshClient()
    client.git.folder.mockResolvedValue({ path: '/repo', state: 'linked', branch: 'feat/login' })
    await openDetail({ tasks: [task('task-12', { seq: 12, title: 'Login', branch: 'feat/login' })] }, client)
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.git.checkout).not.toHaveBeenCalled()
    expect(client.git.createBranch).not.toHaveBeenCalled()
  })

  it('without a linked folder it opens with the prompt and no branch', async () => {
    const client = await freshClient()
    client.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' })
    await openDetail({}, client)
    await pick()
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.git.createBranch).not.toHaveBeenCalled()
    expect(client.terminal.open.mock.lastCall![3]!.prompt).not.toContain('Branch:')
  })

  it('on a git error shows it and opens only on Open anyway, with the current branch', async () => {
    const client = await freshClient()
    client.git.createBranch.mockRejectedValue(Object.assign(new Error('Your local changes would be overwritten'), { code: 'git_failed' }))
    await openDetail({}, client)
    await pick()
    expect(await screen.findByText('Your local changes would be overwritten')).toBeTruthy()
    expect(client.terminal.open).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open anyway' }))
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.terminal.open.mock.lastCall![3]!.prompt).toContain('Branch: main')
    expect(screen.queryByText('Your local changes would be overwritten')).toBeNull()
  })

  it('Cancel clears the error without opening', async () => {
    const client = await freshClient()
    client.git.createBranch.mockRejectedValue(new Error('nope'))
    await openDetail({}, client)
    await pick()
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('nope')).toBeNull()
    expect(client.terminal.open).not.toHaveBeenCalled()
  })

  it('shows Preparing… and opens a single tab on a double pick', async () => {
    const client = await freshClient()
    let release!: () => void
    client.git.createBranch.mockImplementation(() => new Promise((r) => { release = () => r({ path: '/repo', state: 'linked', branch: 'task-12-login' }) }))
    await openDetail({}, client)
    await pick()
    const busy = await screen.findByRole('button', { name: 'Preparing…' })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    await act(async () => release())
    await vi.waitFor(() => expect(client.terminal.open).toHaveBeenCalledTimes(1))
    expect(client.git.createBranch).toHaveBeenCalledTimes(1)
  })

  it('a git error on one task does not follow to another task', async () => {
    const client = await freshClient()
    client.git.createBranch.mockRejectedValue(new Error('conflict on A'))
    const { store } = await openDetail({ tasks: [task('task-12', { seq: 12, title: 'Login' }), task('task-13', { seq: 13, title: 'Other' })] }, client)
    await pick()
    expect(await screen.findByText('conflict on A')).toBeTruthy()
    await act(() => store.dispatch({ type: 'open-task', id: 'task-13' }))
    expect(screen.queryByText('conflict on A')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open anyway' })).toBeNull()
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
    const [, , , opened] = client.terminal.open.mock.lastCall!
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

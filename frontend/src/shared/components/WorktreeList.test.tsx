import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Worktree } from '../../client/types'
import { bootWorkspace, freshClient } from '../../test/boot'
import { pullRequest, task } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const primary: Worktree = { path: '/repo', name: 'main', branch: 'main', head: 'abcdef123', main: true }
const login: Worktree = { path: '/w/login', name: 'Login', branch: 'task-42-login', head: 'abcdef123', main: false, taskId: 'task-42' }
const loose: Worktree = { path: '/w/loose', name: 'Docker', branch: '', head: 'abcdef123', main: false }

async function boot(list: Worktree[] = [primary, login, loose], overrides: Parameters<typeof bootWorkspace>[0] = {}) {
  const client = await freshClient()
  client.worktrees.stored = list
  await bootWorkspace({ tasks: [task('task-42', { seq: 42, title: 'Login con Google', status: 'in_progress' })], ...overrides }, async () => {
    const { Sidebar } = await import('./Sidebar')
    return <Sidebar />
  }, { client })
  const { terminal } = await import('../../store/terminal')
  const section = await screen.findByRole('region', { name: 'Worktrees' })
  return { client, terminal, section: within(section) }
}

const group = (name: string) => within(screen.getByRole('group', { name }))
const choose = async (label: string, option: string | RegExp) => {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: label }))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: option }))
}
const actions = async (name: string, item: string) => {
  fireEvent.click(group(name).getByRole('button', { name: `Actions for ${name}` }))
  fireEvent.click(await screen.findByRole('menuitem', { name: item }))
}

beforeEach(() => localStorage.clear())
afterEach(async () => {
  const { resetTerminalStore } = await import('../../store/terminal')
  resetTerminalStore()
})

describe('WorktreeList', () => {
  it('lists the primary first, with its label and no menu', async () => {
    await boot()
    const names = screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))
    expect(names).toEqual(['main', 'Login', 'Docker'])
    expect(group('main').getByText('primary')).toBeTruthy()
    expect(group('main').queryByRole('button', { name: 'Actions for main' })).toBeNull()
  })

  it('shows the task and branch, or the short sha when detached', async () => {
    await boot()
    expect(group('Login').getByText('#42 Login con Google · task-42-login')).toBeTruthy()
    expect(group('Docker').getByText('abcdef1')).toBeTruthy()
  })

  it('the primary does not repeat its branch', async () => {
    await boot()
    expect(group('main').getAllByText('main')).toHaveLength(1)
  })

  it('no terminals are listed under a worktree, and an agent alive keeps its dot', async () => {
    const { terminal } = await boot()
    await act(() => terminal.openTab('', 80, 24, undefined, 'shell tab', '/w/loose'))
    expect(group('Docker').queryByRole('button', { name: 'shell tab' })).toBeNull()
    expect(group('Docker').queryByLabelText('Agent working')).toBeNull()
    await act(() => terminal.openTab('claude', 80, 24, undefined, 'agent tab', '/w/login'))
    expect(group('Login').queryByRole('button', { name: 'agent tab' })).toBeNull()
    expect(group('Login').getByLabelText('Agent working')).toBeTruthy()
  })

  it('clicking a worktree selects its remembered terminal', async () => {
    const { terminal } = await boot()
    await act(async () => {
      await terminal.openTab('', 80, 24, undefined, 'first', '/w/login')
      await terminal.openTab('', 80, 24, undefined, 'other', '/w/loose')
    })
    fireEvent.click(group('Login').getByRole('button', { name: /^Login/ }))
    expect(terminal.getState().activeId).toBe('term-1')
  })

  it('click selects the worktree and opens nothing', async () => {
    const { client, terminal } = await boot()
    const reveal = terminal.getState().reveal
    fireEvent.click(group('Login').getByRole('button', { name: /^Login/ }))
    expect(terminal.getState().selected).toBe('/w/login')
    expect(terminal.getState().reveal).toBe(reveal + 1)
    expect(client.terminal.open).not.toHaveBeenCalled()
    expect(group('Login').getByRole('button', { name: /^Login/ }).closest('.side-row')?.classList.contains('on')).toBe(true)
  })

  it('the row shows waiting when any of its terminals waits', async () => {
    const { terminal } = await boot()
    await act(() => terminal.openTab('claude', 80, 24, undefined, 'waiting agent', '/w/login'))
    act(() => { terminal.selectWorktree('/repo'); terminal.markWaiting('term-1') })
    expect(screen.getByRole('group', { name: 'Login' }).querySelector('.tab-waiting')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'main' }).querySelector('.tab-waiting')).toBeNull()
  })

  it('Other terminals appears only with orphan tabs and selects them', async () => {
    const { terminal } = await boot()
    expect(screen.queryByRole('button', { name: 'Other terminals' })).toBeNull()
    await act(() => terminal.openTab('', 80, 24, undefined, 'orphan', '/gone'))
    act(() => terminal.selectWorktree('/repo'))
    fireEvent.click(screen.getByRole('button', { name: 'Other terminals' }))
    expect(terminal.getState().selected).toBe('other')
    expect(terminal.getState().activeId).toBe('term-1')
    expect(screen.queryByRole('button', { name: 'orphan' })).toBeNull()
    act(() => terminal.exited('term-1'))
    expect(screen.queryByRole('button', { name: 'Other terminals' })).toBeNull()
  })

  it('the + of a worktree opens a shell in it', async () => {
    const { client } = await boot()
    fireEvent.click(group('Docker').getByRole('button', { name: 'New terminal in Docker' }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenCalledWith('', '', 80, 24, undefined, '/w/loose'))
  })

  it('a done task offers to remove and never removes on its own', async () => {
    const { client } = await boot([primary, login], { tasks: [task('task-42', { seq: 42, title: 'Login', status: 'completed' })] })
    fireEvent.click(group('Login').getByRole('button', { name: 'Task done · Remove worktree?' }))
    await waitFor(() => expect(client.worktrees.remove).toHaveBeenCalledWith('/w/login', false, 0))
  })

  it('a merged PR offers it too; a task in progress does not', async () => {
    const { client } = await boot([primary, login], { pullRequests: [pullRequest('pr-1', { taskId: 'task-42', state: 'merged' })] })
    expect(group('Login').getByRole('button', { name: 'Task done · Remove worktree?' })).toBeTruthy()
    expect(client.worktrees.remove).not.toHaveBeenCalled()
  })

  it('in progress there is no such offer', async () => {
    await boot([primary, login])
    expect(screen.queryByRole('button', { name: 'Task done · Remove worktree?' })).toBeNull()
  })
})

describe('removing a worktree', () => {
  it('clean and with no tabs it goes without force and without asking', async () => {
    const { client } = await boot()
    await actions('Docker', 'Remove')
    await waitFor(() => expect(client.worktrees.remove).toHaveBeenCalledWith('/w/loose', false, 0))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Docker' })).toBeNull())
  })

  it('with changes it shows the numbers and forces only after confirming', async () => {
    const { client, terminal } = await boot()
    client.worktrees.changes.mockResolvedValue({ uncommitted: 3, unpushed: 2, ignored: 0 })
    await act(() => terminal.openTab('', 80, 24, undefined, 'tab', '/w/loose'))
    await actions('Docker', 'Remove')
    expect(await screen.findByText('3 uncommitted changes · 2 unpushed commits · 1 terminal will close')).toBeTruthy()
    expect(client.worktrees.remove).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(client.worktrees.remove).toHaveBeenCalledWith('/w/loose', true, 3))
    await waitFor(() => expect(terminal.getState().tabs).toEqual([]))
    expect(client.terminal.close).toHaveBeenCalledWith('term-1')
  })

  it('unpushed commits alone do not force: they stay on the branch', async () => {
    const { client } = await boot()
    client.worktrees.changes.mockResolvedValue({ uncommitted: 0, unpushed: 2, ignored: 0 })
    await actions('Docker', 'Remove')
    await screen.findByText('2 unpushed commits')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(client.worktrees.remove).toHaveBeenCalledWith('/w/loose', false, 0))
  })

  it('ignored files like .env ask first, though git would remove them without force', async () => {
    const { client } = await boot()
    client.worktrees.changes.mockResolvedValue({ uncommitted: 0, unpushed: 0, ignored: 1 })
    await actions('Docker', 'Remove')
    expect(await screen.findByText('1 ignored file (.env and the like)')).toBeTruthy()
    expect(client.worktrees.remove).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(client.worktrees.remove).toHaveBeenCalledWith('/w/loose', false, 0))
  })

  it('tabs stay when git refuses, and Remove anyway forces after that', async () => {
    const { client, terminal } = await boot()
    await act(() => terminal.openTab('', 80, 24, undefined, 'tab', '/w/loose'))
    client.worktrees.remove.mockRejectedValueOnce(Object.assign(new Error('contains submodules'), { code: 'worktree_failed' }))
    await actions('Docker', 'Remove')
    await screen.findByText('1 terminal will close')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('contains submodules')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove anyway' }))
    await waitFor(() => expect(client.worktrees.remove).toHaveBeenLastCalledWith('/w/loose', true, 0))
  })

  it('changes that appeared meanwhile are counted again and shown', async () => {
    const { client } = await boot()
    client.worktrees.changes.mockResolvedValueOnce({ uncommitted: 1, unpushed: 0, ignored: 0 })
    client.worktrees.changes.mockResolvedValueOnce({ uncommitted: 4, unpushed: 0, ignored: 0 })
    client.worktrees.remove.mockRejectedValueOnce(Object.assign(new Error('there are new changes'), { code: 'worktree_changed' }))
    await actions('Docker', 'Remove')
    await screen.findByText('1 uncommitted change')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('4 uncommitted changes')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(client.worktrees.remove).toHaveBeenLastCalledWith('/w/loose', true, 4))
  })

  it('open tabs alone ask, and go without force', async () => {
    const { client, terminal } = await boot()
    await act(() => terminal.openTab('', 80, 24, undefined, 'tab', '/w/loose'))
    await actions('Docker', 'Remove')
    expect(await screen.findByText('1 terminal will close')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(client.worktrees.remove).toHaveBeenCalledWith('/w/loose', false, 0))
  })

  it('Cancel does nothing', async () => {
    const { client, terminal } = await boot()
    client.worktrees.changes.mockResolvedValue({ uncommitted: 1, unpushed: 0, ignored: 0 })
    await act(() => terminal.openTab('', 80, 24, undefined, 'tab', '/w/loose'))
    await actions('Docker', 'Remove')
    await screen.findByText('1 uncommitted change · 1 terminal will close')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(client.worktrees.remove).not.toHaveBeenCalled()
    expect(terminal.getState().tabs).toHaveLength(1)
  })

  it('a failure stays on screen', async () => {
    const { client } = await boot()
    client.worktrees.remove.mockRejectedValueOnce(Object.assign(new Error('it is locked'), { code: 'worktree_failed' }))
    await actions('Docker', 'Remove')
    expect(await screen.findByText('it is locked')).toBeTruthy()
  })
})

describe('rename and link', () => {
  it('renaming changes the name, not the branch', async () => {
    const { client } = await boot()
    await actions('Login', 'Rename')
    fireEvent.change(await screen.findByRole('textbox', { name: 'Worktree name' }), { target: { value: 'Otro' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(client.worktrees.rename).toHaveBeenCalledWith('/w/login', 'Otro'))
    expect(await screen.findByRole('group', { name: 'Otro' })).toBeTruthy()
  })

  it('only a loose worktree offers Link to task', async () => {
    await boot()
    fireEvent.click(group('Login').getByRole('button', { name: 'Actions for Login' }))
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Link to task' })).toBeNull()
  })

  it('linking ties it to the task and claims it', async () => {
    const { client } = await boot()
    client.mutated = []
    await actions('Docker', 'Link to task')
    await screen.findByRole('dialog')
    await choose('Task', /#42 Login con Google/)
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))
    await waitFor(() => expect(client.worktrees.link).toHaveBeenCalledWith('/w/loose', 'task-42'))
    expect(client.mutated.flat().map((o) => o.op)).toContain('task.assign')
  })
})

describe('New worktree', () => {
  const open = async (section: ReturnType<typeof within>) => {
    fireEvent.click(section.getByRole('button', { name: 'New worktree' }))
    return within(await screen.findByRole('dialog'))
  }

  const nameIt = (dialog: ReturnType<typeof within>, value: string) =>
    fireEvent.change(dialog.getByRole('textbox', { name: 'Worktree name' }), { target: { value } })
  const branchField = (dialog: ReturnType<typeof within>) => dialog.getByRole('textbox', { name: 'Branch' }) as HTMLInputElement

  it('uses the shared controls, not native selects', async () => {
    const { section } = await boot()
    await open(section)
    const box = screen.getByRole('dialog')
    expect(box.querySelector('select')).toBeNull()
    expect(box.querySelector('form')?.classList.contains('create-task')).toBe(true)
    for (const name of ['Start from', 'Task', 'Agent']) expect(within(box).getByRole('button', { name })).toBeTruthy()
  })

  it('suggests the branch from the name, and a free one', async () => {
    const { client, section } = await boot()
    client.git.allBranches.mockResolvedValue([{ name: 'probar-docker', remote: false }] as never)
    const dialog = await open(section)
    nameIt(dialog, 'Probar Docker')
    await waitFor(() => expect(branchField(dialog).value).toBe('probar-docker-2'))
  })

  it('lets you write the branch, which then stops following the name', async () => {
    const { client, section } = await boot()
    const dialog = await open(section)
    nameIt(dialog, 'Probar Docker')
    fireEvent.change(branchField(dialog), { target: { value: 'feat/docker' } })
    nameIt(dialog, 'Otro nombre')
    expect(branchField(dialog).value).toBe('feat/docker')
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(client.worktrees.create).toHaveBeenCalledWith({ name: 'Otro nombre', branch: 'feat/docker' }))
  })

  it('with no task it creates a loose one from the chosen branch, and opens the agent in it', async () => {
    const { client, section } = await boot()
    client.git.allBranches.mockResolvedValue([{ name: 'develop', remote: false }, { name: 'origin/main', remote: true }] as never)
    const dialog = await open(section)
    nameIt(dialog, 'Probar Docker')
    await waitFor(() => expect(client.git.allBranches).toHaveBeenCalled())
    await act(async () => {})
    await choose('Start from', 'develop')
    await choose('Agent', 'Claude Code')
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(client.worktrees.create).toHaveBeenCalledWith({ name: 'Probar Docker', branch: 'probar-docker', base: 'develop' }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenCalledWith('', 'claude', 80, 24, undefined, '/repo.worktrees/Probar Docker'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('Shell opens a plain terminal in it', async () => {
    const { client, section } = await boot()
    const dialog = await open(section)
    nameIt(dialog, 'x')
    await act(async () => {})
    await choose('Agent', 'Shell')
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenCalledWith('', '', 80, 24, undefined, '/repo.worktrees/x'))
  })

  it('the agent defaults to the first one installed', async () => {
    const { section } = await boot()
    const dialog = await open(section)
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Agent' }).textContent).toContain('Claude Code'))
  })

  it('a loose name whose branch is taken gets a free one, like its folder', async () => {
    const { client, section } = await boot()
    client.git.allBranches.mockResolvedValue([{ name: 'login', remote: false }, { name: 'origin/login-2', remote: true }] as never)
    const dialog = await open(section)
    nameIt(dialog, 'Login!')
    await waitFor(() => expect(branchField(dialog).value).toBe('login-3'))
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(client.worktrees.create).toHaveBeenCalledWith({ name: 'Login!', branch: 'login-3' }))
  })

  it('a loose worktree named main does not try to use the primary branch', async () => {
    const { client, section } = await boot()
    const dialog = await open(section)
    nameIt(dialog, 'main')
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(client.worktrees.create).toHaveBeenCalledWith({ name: 'main', branch: 'main-2' }))
  })

  it('needs a name, a branch or a task', async () => {
    const { section } = await boot()
    const dialog = await open(section)
    expect((dialog.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(branchField(dialog), { target: { value: 'feat/x' } })
    expect((dialog.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('with a task it behaves like Work on this, suggesting its branch', async () => {
    const { client, section } = await boot([primary], { tasks: [task('task-7', { seq: 7, title: 'Pagos' })] })
    client.mutated = []
    const dialog = await open(section)
    nameIt(dialog, 'pagos')
    await choose('Task', /#7 Pagos/)
    expect(branchField(dialog).value).toBe('task-7-pagos')
    await choose('Agent', 'Claude Code')
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenCalled())
    expect(client.worktrees.create).toHaveBeenCalledWith({ name: 'pagos', branch: 'task-7-pagos', taskId: 'task-7' })
    const [, cli, , , opened, where] = client.terminal.open.mock.lastCall!
    expect(cli).toBe('claude')
    expect(opened!.prompt).toContain('# Task #7: Pagos')
    expect(where).toBe('/repo.worktrees/pagos')
    expect(client.mutated.flat().map((o) => o.op)).toContain('task.assign')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('with a task you can write another branch, and it is saved on the task', async () => {
    const { client, section } = await boot([primary], { tasks: [task('task-7', { seq: 7, title: 'Pagos' })] })
    client.mutated = []
    const dialog = await open(section)
    await choose('Task', /#7 Pagos/)
    fireEvent.change(branchField(dialog), { target: { value: 'feat/pagos' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(client.worktrees.create).toHaveBeenCalledWith({ name: 'feat/pagos', branch: 'feat/pagos', taskId: 'task-7' }))
    await waitFor(() => expect(client.mutated.flat()).toContainEqual(expect.objectContaining({ op: 'task.update', payload: { branch: 'feat/pagos' } })))
  })

  it('a task that already has a branch keeps it: that branch is what ties the work together', async () => {
    const { section } = await boot([primary], { tasks: [task('task-7', { seq: 7, title: 'Pagos', branch: 'feat/shared' })] })
    const dialog = await open(section)
    await choose('Task', /#7 Pagos/)
    expect(branchField(dialog).value).toBe('feat/shared')
    expect(branchField(dialog).readOnly).toBe(true)
  })

  it('completed tasks are not offered', async () => {
    const { section } = await boot([primary], { tasks: [task('task-7', { seq: 7, title: 'Pagos', status: 'completed' }), task('task-8', { seq: 8, title: 'Abierta' })] })
    await open(section)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Task' }))
    expect(await screen.findByRole('menuitemradio', { name: /#8 Abierta/ })).toBeTruthy()
    expect(screen.queryByRole('menuitemradio', { name: /#7 Pagos/ })).toBeNull()
  })

  it('a failure stays in the dialog', async () => {
    const { client, section } = await boot()
    client.worktrees.create.mockRejectedValueOnce(new Error('no permission'))
    const dialog = await open(section)
    nameIt(dialog, 'x')
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
    expect(await dialog.findByText('no permission')).toBeTruthy()
    expect(client.terminal.open).not.toHaveBeenCalled()
  })
})

describe('without a clone', () => {
  it('tabs are not repeated in the sidebar', async () => {
    const client = await freshClient()
    await bootWorkspace({}, async () => {
      const { Sidebar } = await import('./Sidebar')
      return <Sidebar />
    }, { client })
    const { terminal } = await import('../../store/terminal')
    await act(() => terminal.openTab(''))
    expect(screen.queryByRole('region', { name: 'Terminals' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Worktrees' })).toBeNull()
  })
})

it("the current project's sidebar does not show another project's agent", async () => {
  const { terminal } = await boot()
  act(() => {
    terminal.addTab({ id: 'other-project', cli: 'claude', title: 'Claude Code', active: true, worktree: '/repo' }, 'P1')
    terminal.markWaiting('other-project')
  })
  expect(screen.getByRole('region', { name: 'Worktrees' }).querySelector('.tab-waiting')).toBeNull()
})

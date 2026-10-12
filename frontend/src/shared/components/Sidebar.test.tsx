import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { agent, task, thread, user } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

async function bootSidebar(overrides: Parameters<typeof bootWorkspace>[0] = {}) {
  const onCollapse = vi.fn()
  const booted = await bootWorkspace(overrides, async () => {
    const { Sidebar } = await import('./Sidebar')
    return <Sidebar onCollapse={onCollapse} />
  })
  const { terminal } = await import('../../store/terminal')
  return {
    get store() {
      return booted.store
    },
    client: booted.client,
    terminal,
    onCollapse,
  }
}

const terminals = () => within(screen.getByRole('region', { name: 'Terminals' }))

describe('Sidebar (R1)', () => {
  beforeEach(() => localStorage.clear())

  it('lists terminals in the Terminals section with their CLI tag', async () => {
    const { terminal } = await bootSidebar()
    expect(terminals().getByText('No terminals')).toBeTruthy()
    await act(() => terminal.openTab('claude'))
    const row = terminals().getByRole('button', { name: /Claude Code$/ })
    expect(row.textContent).toContain('CLAUDE')
  })

  it('picking a row shows that terminal in Desk', async () => {
    const ctx = await bootSidebar()
    const { terminal } = ctx
    await act(() => terminal.openTab(''))
    await act(() => terminal.openTab('claude'))
    fireEvent.click(terminals().getByRole('button', { name: /Shell$/ }))
    expect(terminal.getState().activeId).toBe('term-1')
    expect(ctx.store.view).toBe('terminal')
  })

  it('opens a terminal from the section +', async () => {
    const { terminal } = await bootSidebar()
    fireEvent.click(terminals().getByRole('button', { name: 'New terminal' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Shell$/ }))
    await vi.waitFor(() => expect(terminal.getState().tabs).toHaveLength(1))
  })

  it('renames and closes from the row menu', async () => {
    const { terminal } = await bootSidebar()
    await act(() => terminal.openTab(''))
    fireEvent.click(screen.getByRole('button', { name: 'Shell actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    const input = screen.getByRole('textbox', { name: 'Terminal name' })
    fireEvent.change(input, { target: { value: 'server' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(terminals().getByRole('button', { name: /server$/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'server actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close' }))
    await vi.waitFor(() => expect(terminal.getState().tabs).toHaveLength(0))
  })

  it('hides the Terminals section in the tabs layout', async () => {
    const { terminal } = await bootSidebar()
    act(() => terminal.setLayout('tabs'))
    await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'Terminals' })).toBeNull())
  })

  it('collapses a section and remembers it', async () => {
    await bootSidebar()
    fireEvent.click(screen.getByRole('button', { name: 'Terminals' }))
    expect(localStorage.getItem('teamup.section.terminals')).toBe('false')
    expect(screen.getByRole('button', { name: 'Terminals' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('has no Repository or Connected section', async () => {
    await bootSidebar()
    expect(screen.queryByText('Repository')).toBeNull()
    expect(screen.queryByText('Connected')).toBeNull()
  })

  it('collapses the whole sidebar', async () => {
    const { onCollapse } = await bootSidebar()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(onCollapse).toHaveBeenCalled()
  })
})

describe('Sidebar by view', () => {
  beforeEach(() => localStorage.clear())

  it('Desk lists terminals and nothing of the other views', async () => {
    await bootSidebar()
    expect(screen.getByRole('region', { name: 'Terminals' })).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Conversations' })).toBeNull()
  })

  it('Tasks lists the tasks grouped by status and opens one', async () => {
    const ctx = await bootSidebar({
      tasks: [task('t1', { seq: 12, title: 'Login', status: 'in_progress' }), task('t2', { seq: 13, title: 'Docs' })],
    })
    act(() => ctx.store.openView('tasks'))
    expect(screen.queryByRole('region', { name: 'Terminals' })).toBeNull()
    const doing = within(screen.getByRole('region', { name: 'In progress · 1' }))
    expect(screen.getByRole('region', { name: 'Backlog · 1' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Review · 0' })).toBeTruthy()
    fireEvent.click(doing.getByRole('button', { name: /Login/ }))
    expect(ctx.store.taskId).toBe('t1')
    expect(doing.getByRole('button', { name: /Login/ }).className).toContain('on')
  })

  it('Team lists Groups, People and Agents', async () => {
    const general = { ...thread('thread-general-ws-1', 'project'), title: 'General', visibility: 'team' as const }
    const ctx = await bootSidebar({ users: [user('user-1', 'Fran'), user('user-2', 'Ana')], agents: [agent('agent-1', 'Claude')], threads: [general] })
    act(() => ctx.store.openView('team'))
    const list = within(screen.getByRole('navigation', { name: 'Conversations' }))
    expect(list.getAllByRole('heading').map((h) => h.textContent)).toEqual([expect.stringMatching(/^Groups/), expect.stringMatching(/^People/), 'Agents'])
    expect(list.getByRole('button', { name: 'New group' })).toBeTruthy()
    fireEvent.click(list.getByRole('button', { name: /Ana/ }))
    expect(ctx.store.memberId).toBe('user-2')
  })

  it('Settings lists its sections and picks one', async () => {
    const ctx = await bootSidebar()
    act(() => ctx.store.openView('settings'))
    const nav = within(screen.getByRole('navigation', { name: 'Settings sections' }))
    fireEvent.click(nav.getByRole('button', { name: 'Account' }))
    expect(ctx.store.settingsSection).toBe('account')
    expect(nav.getByRole('button', { name: 'Account' }).getAttribute('aria-current')).toBe('page')
  })
})

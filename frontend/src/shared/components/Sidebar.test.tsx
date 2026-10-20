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

describe('Sidebar (R1)', () => {
  beforeEach(() => localStorage.clear())

  it('collapses a section and remembers it', async () => {
    const ctx = await bootSidebar()
    act(() => ctx.store.openView('tasks'))
    fireEvent.click(screen.getByRole('button', { name: 'Backlog · 0' }))
    expect(localStorage.getItem('teamup.section.tasks-backlog')).toBe('false')
    expect(screen.getByRole('button', { name: 'Backlog · 0' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('has no Repository section', async () => {
    await bootSidebar()
    expect(screen.queryByText('Repository')).toBeNull()
  })

  it('Desk shows Terminals, Working now and Recent branches; the other views do not', async () => {
    const ctx = await bootSidebar()
    expect(screen.getByRole('region', { name: 'Working now' })).toBeTruthy()
    await screen.findByRole('region', { name: 'Recent branches' })
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Terminals', 'Working now', 'Recent branches'])
    act(() => ctx.store.openView('tasks'))
    expect(screen.queryByRole('region', { name: 'Working now' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Recent branches' })).toBeNull()
  })

  it('collapses the whole sidebar', async () => {
    const { onCollapse } = await bootSidebar()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(onCollapse).toHaveBeenCalled()
  })
})

describe('Sidebar by view', () => {
  beforeEach(() => localStorage.clear())

  it('Desk has a Terminals section and nothing of the other views', async () => {
    const { terminal } = await bootSidebar()
    await act(() => terminal.openTab(''))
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

  it('Team lists Groups and People, no Agents', async () => {
    const general = { ...thread('thread-general-ws-1', 'project'), title: 'General', visibility: 'team' as const }
    const ctx = await bootSidebar({ users: [user('user-1', 'Fran'), user('user-2', 'Ana')], agents: [agent('agent-1', 'Claude')], threads: [general] })
    act(() => ctx.store.openView('team'))
    const list = within(screen.getByRole('navigation', { name: 'Conversations' }))
    expect(list.getAllByRole('heading').map((h) => h.textContent)).toEqual([expect.stringMatching(/^Groups/), expect.stringMatching(/^People/)])
    expect(list.queryByRole('button', { name: /Claude/ })).toBeNull()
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

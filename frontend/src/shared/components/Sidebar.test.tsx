import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

async function bootSidebar() {
  const onCollapse = vi.fn()
  const booted = await bootWorkspace({}, async () => {
    const { Sidebar } = await import('./Sidebar')
    return <Sidebar onCollapse={onCollapse} />
  })
  const { terminal } = await import('../../store/terminal')
  return { ...booted, terminal, onCollapse }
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
    const { terminal, store } = await bootSidebar()
    await act(() => terminal.openTab(''))
    await act(() => terminal.openTab('claude'))
    act(() => store.openView('overview'))
    fireEvent.click(terminals().getByRole('button', { name: /Shell$/ }))
    expect(terminal.getState().activeId).toBe('term-1')
    expect(store.view).toBe('terminal')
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
    expect(screen.queryByRole('region', { name: 'Terminals' })).toBeNull()
  })

  it('collapses a section and remembers it', async () => {
    await bootSidebar()
    fireEvent.click(screen.getByRole('button', { name: 'Repository' }))
    expect(localStorage.getItem('teamup.section.repository')).toBe('false')
    expect(screen.getByRole('button', { name: 'Repository' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps Connected closed until opened', async () => {
    await bootSidebar()
    expect(screen.getByRole('button', { name: 'Connected' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('collapses the whole sidebar', async () => {
    const { onCollapse } = await bootSidebar()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(onCollapse).toHaveBeenCalled()
  })
})

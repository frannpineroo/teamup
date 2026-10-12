import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())
// xterm needs a real canvas; the shell only cares which terminal is shown.
vi.mock('../shared/components/TerminalView', () => ({
  TerminalView: ({ tab, visible }: { tab: { id: string }; visible: boolean }) => <div data-testid={`terminal-${tab.id}`} hidden={!visible} />,
}))

beforeEach(() => localStorage.clear())

async function app() {
  const { default: App } = await import('../App')
  return <App />
}

const rail = () => within(screen.getByRole('navigation', { name: 'Views' }))

describe('a file in the center', () => {
  it('opens over the current view and × goes back to it', async () => {
    const ctx = await bootWorkspace({}, app)
    fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
    act(() => ctx.store.openFile('src/app.ts'))
    expect(await screen.findByRole('heading', { name: 'app.ts' })).toBeTruthy()
    expect(document.querySelector('.file-head .mute')?.textContent).toBe('src/app.ts')
    fireEvent.click(screen.getByRole('button', { name: 'Close file' }))
    expect(screen.queryByRole('heading', { name: 'app.ts' })).toBeNull()
    expect(ctx.store.view).toBe('tasks')
    expect(rail().getByRole('button', { name: 'Tasks' }).getAttribute('aria-current')).toBe('page')
  })

  it('picking a view in the rail closes it', async () => {
    const ctx = await bootWorkspace({}, app)
    act(() => ctx.store.openFile('src/app.ts'))
    await screen.findByRole('heading', { name: 'app.ts' })
    fireEvent.click(rail().getByRole('button', { name: 'Overview' }))
    expect(screen.queryByRole('button', { name: 'Close file' })).toBeNull()
  })

  it('opening a terminal closes the file and keeps the terminal alive', async () => {
    const ctx = await bootWorkspace({}, app)
    act(() => ctx.store.openFile('src/app.ts'))
    await screen.findByRole('heading', { name: 'app.ts' })
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab(''))
    expect(screen.queryByRole('button', { name: 'Close file' })).toBeNull()
    expect(screen.getByTestId(`terminal-${terminal.getState().tabs[0].id}`).hidden).toBe(false)
  })

  it('clicking the highlighted view closes the file instead of hiding the sidebar', async () => {
    const ctx = await bootWorkspace({}, app)
    act(() => ctx.store.openFile('src/app.ts'))
    await screen.findByRole('heading', { name: 'app.ts' })
    fireEvent.click(rail().getByRole('button', { name: 'Desk' }))
    expect(screen.queryByRole('button', { name: 'Close file' })).toBeNull()
    expect(document.querySelector('aside.sidebar')).not.toBeNull()
  })

  it('Ctrl+` with a file over Desk shows Desk', async () => {
    const ctx = await bootWorkspace({}, app)
    act(() => ctx.store.openFile('src/app.ts'))
    await screen.findByRole('heading', { name: 'app.ts' })
    fireEvent.keyDown(window, { key: '`', ctrlKey: true })
    expect(ctx.store.view).toBe('terminal')
    expect(screen.queryByRole('button', { name: 'Close file' })).toBeNull()
  })
})

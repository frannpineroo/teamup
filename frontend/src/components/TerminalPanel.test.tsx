import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())
vi.mock('./TerminalView', () => ({
  TerminalView: ({ tab, visible }: { tab: { id: string }; visible: boolean }) => (
    <div data-testid={`terminal-${tab.id}`} hidden={!visible} />
  ),
}))

let client: FakeClient
beforeEach(async () => {
  client = installFakeClient()
  const { resetTerminalStore } = await import('../store/terminal')
  resetTerminalStore()
})

async function renderPanel() {
  const { TerminalPanel } = await import('./TerminalPanel')
  const store = await import('../store/terminal')
  render(<TerminalPanel />)
  await screen.findByRole('button', { name: 'New terminal' })
  return store
}

describe('TerminalPanel', () => {
  it('starts collapsed; Ctrl+` opens and hides it', async () => {
    const { terminal } = await renderPanel()
    expect(terminal.getState().mode).toBe('collapsed')
    act(() => void fireEvent.keyDown(window, { key: '`', ctrlKey: true }))
    expect(terminal.getState().mode).toBe('open')
    act(() => void fireEvent.keyDown(window, { key: '`', ctrlKey: true }))
    expect(terminal.getState().mode).toBe('collapsed')
  })

  it('opens a tab from the menu and shows its view', async () => {
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Claude Code/ }))
    const tab = await screen.findByRole('tab', { name: /Claude Code/ })
    expect(tab.getAttribute('aria-selected')).toBe('true')
    expect((screen.getByTestId('terminal-term-1') as HTMLElement).hidden).toBe(false)
  })

  it('asks before closing a tab that is running something', async () => {
    const { terminal } = await renderPanel()
    await act(() => terminal.openTab('claude'))
    client.terminal.list.mockResolvedValue([{ id: 'term-1', cli: 'claude', title: 'Claude Code', active: true }])
    fireEvent.click(screen.getByRole('button', { name: 'Close Claude Code' }))
    await screen.findByRole('dialog', { name: 'Close terminal' })
    expect(client.terminal.close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await vi.waitFor(() => expect(client.terminal.close).toHaveBeenCalledWith('term-1'))
  })

  it('closes an idle tab right away', async () => {
    const { terminal } = await renderPanel()
    await act(() => terminal.openTab(''))
    fireEvent.click(screen.getByRole('button', { name: 'Close Shell' }))
    await vi.waitFor(() => expect(client.terminal.close).toHaveBeenCalledWith('term-1'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('marks an exited tab', async () => {
    const { terminal } = await renderPanel()
    await act(() => terminal.openTab(''))
    act(() => terminal.markExited('term-1', 0))
    expect(screen.getByRole('tab', { name: /Shell/ }).getAttribute('data-exited')).toBe('true')
  })

  it('maximizes, restores and collapses', async () => {
    const { terminal } = await renderPanel()
    act(() => terminal.setMode('open'))
    fireEvent.click(screen.getByRole('button', { name: 'Maximize terminal' }))
    expect(terminal.getState().mode).toBe('maximized')
    fireEvent.click(screen.getByRole('button', { name: 'Restore terminal' }))
    expect(terminal.getState().mode).toBe('open')
    fireEvent.click(screen.getByRole('button', { name: 'Hide terminal' }))
    expect(terminal.getState().mode).toBe('collapsed')
  })

  it('shows an error banner with Retry when opening fails', async () => {
    await renderPanel()
    client.terminal.open.mockRejectedValueOnce(new Error('could not start the terminal'))
    fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Shell/ }))
    await screen.findByText('could not start the terminal')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByRole('tab', { name: /Shell/ })
  })

  it('explains that Windows is not supported yet', async () => {
    client.terminal.supported.mockResolvedValue(false)
    const { TerminalPanel } = await import('./TerminalPanel')
    render(<TerminalPanel />)
    await screen.findByText('The terminal is not available on Windows yet')
    expect(screen.queryByRole('button', { name: 'New terminal' })).toBeNull()
  })
})

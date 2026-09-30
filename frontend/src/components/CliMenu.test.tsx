import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

let client: FakeClient
beforeEach(() => {
  client = installFakeClient()
})

async function renderMenu() {
  const { CliMenu } = await import('./CliMenu')
  const onPick = vi.fn()
  const onClose = vi.fn()
  render(<CliMenu onPick={onPick} onClose={onClose} />)
  await screen.findByRole('menuitem', { name: /Shell/ })
  return { onPick, onClose }
}

describe('CliMenu', () => {
  it('lists installed CLIs, then Shell, then the ones not installed', async () => {
    await renderMenu()
    const items = screen.getAllByRole('menuitem').map((el) => el.textContent)
    expect(items[0]).toContain('Claude Code')
    expect(items[1]).toContain('Shell')
    expect(items[2]).toContain('Codex')
    expect(items[2]).toContain('Not installed · opens the install command')
    expect(items[3]).toContain('Detect again')
  })

  it('picks a CLI, a plain shell or a missing CLI by id', async () => {
    const { onPick } = await renderMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /Codex/ }))
    expect(onPick).toHaveBeenCalledWith('codex')
    fireEvent.click(screen.getByRole('menuitem', { name: /Shell/ }))
    expect(onPick).toHaveBeenCalledWith('')
  })

  it('warns when detection failed and detects again on demand', async () => {
    client.terminalClis = { failed: true, clis: client.terminalClis.clis.map((c) => ({ ...c, installed: false })) }
    await renderMenu()
    expect(screen.getByText('Could not detect agent CLIs').textContent).toBe('Could not detect agent CLIs')
    fireEvent.click(screen.getByRole('menuitem', { name: /Detect again/ }))
    await waitFor(() => expect(client.terminal.clis).toHaveBeenLastCalledWith(true))
  })

  it('closes on Escape', async () => {
    const { onClose } = await renderMenu()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })
})

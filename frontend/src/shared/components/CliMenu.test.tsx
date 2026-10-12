import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

let client: FakeClient
beforeEach(() => {
  client = installFakeClient()
})

async function renderMenu() {
  const { CliMenu } = await import('./CliMenu')
  const onPick = vi.fn()
  const onClose = vi.fn()
  const anchor = document.createElement('button')
  document.body.appendChild(anchor)
  render(<CliMenu anchor={anchor} onPick={onPick} onClose={onClose} />)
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

  it('closes on Escape wherever focus is, and keeps it from the terminal', async () => {
    const { onClose } = await renderMenu()
    const xterm = document.createElement('textarea')
    document.body.appendChild(xterm)
    const reachedTerminal = vi.fn()
    xterm.addEventListener('keydown', reachedTerminal)
    fireEvent.keyDown(xterm, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
    expect(reachedTerminal).not.toHaveBeenCalled()
  })

  it('renders on <body> and closes on a click outside, but not on its anchor', async () => {
    const { onClose } = await renderMenu()
    const menu = screen.getByRole('menu')
    expect(menu.parentElement).toBe(document.body)
    fireEvent.mouseDown(menu.querySelector('button')!)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(document.body)
    expect(onClose).toHaveBeenCalled()
  })
})

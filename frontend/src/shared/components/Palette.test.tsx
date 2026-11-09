import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../../test/boot'
import { thread, user } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const GENERAL = 'thread-general-ws-1'
const general = { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const }

async function openPalette(prepare?: (client: Awaited<ReturnType<typeof freshClient>>) => void) {
  const client = await freshClient()
  prepare?.(client)
  const overlays = async () => {
    const { Overlays } = await import('./Overlays')
    return <Overlays />
  }
  const ctx = await bootWorkspace({ users: [user('user-1', 'Fran'), user('user-2', 'Ana')], threads: [general] }, overlays, { client })
  await act(async () => ctx.store.dispatch({ type: 'set-palette', open: true }))
  return ctx
}

const options = () => screen.getAllByRole('option').map((o) => o.textContent)

describe('command palette', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('lists exactly Open terminal, Create task and Send message, in that order', async () => {
    await openPalette()
    await waitFor(() => expect(options()).toEqual(['Open terminal', 'Create task', 'Send message']))
  })

  it('filters by text', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await openPalette()
    fireEvent.change(screen.getByPlaceholderText('Search or run a command'), { target: { value: 'mess' } })
    await act(async () => {
      vi.advanceTimersByTime(200)
    })
    expect(options()).toEqual(['Send message'])
  })

  it('says when nothing matches', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await openPalette()
    fireEvent.change(screen.getByPlaceholderText('Search or run a command'), { target: { value: 'zzzz-nothing' } })
    await act(async () => {
      vi.advanceTimersByTime(200)
    })
    expect(screen.getByText('No matches')).toBeTruthy()
  })

  it('Open terminal opens a plain shell, not an agent', async () => {
    const ctx = await openPalette()
    fireEvent.click(await screen.findByRole('option', { name: 'Open terminal' }))
    const { terminal } = await import('../../store/terminal')
    await waitFor(() => expect(terminal.getState().tabs).toHaveLength(1))
    expect(ctx.client.terminal.open).toHaveBeenCalledWith('', '', 80, 24, undefined)
    expect(ctx.store.paletteOpen).toBe(false)
  })

  it('offers no Open terminal where terminals are not supported', async () => {
    await openPalette((c) => c.terminal.supported.mockResolvedValue(false))
    await act(async () => {})
    expect(options()).toEqual(['Create task', 'Send message'])
  })

  it('runs the highlighted command with the keyboard', async () => {
    const ctx = await openPalette()
    await screen.findByRole('option', { name: 'Open terminal' })
    const input = screen.getByPlaceholderText('Search or run a command')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(ctx.store.prompt).toBe('create-task')
  })

  it('Send message picks a group or a person and opens it in Team with the composer ready', async () => {
    const ctx = await openPalette()
    fireEvent.click(await screen.findByRole('option', { name: 'Send message' }))
    const dialog = await screen.findByRole('dialog', { name: 'Send message' })
    expect(dialog.textContent).toContain('General')
    expect(dialog.textContent).toContain('Ana')
    expect(dialog.textContent).not.toContain('Fran')
    const focus = ctx.store.composerFocus
    fireEvent.click(screen.getByRole('button', { name: /Ana/ }))
    expect(ctx.store.view).toBe('team')
    expect(ctx.store.memberId).toBe('user-2')
    expect(ctx.store.composerFocus).toBe(focus + 1)
    expect(screen.queryByRole('dialog', { name: 'Send message' })).toBeNull()
  })

  it('is an accessible dialog: named, with a combobox over a listbox of options', async () => {
    await openPalette()
    await screen.findByRole('option', { name: 'Open terminal' })
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeTruthy()
    const box = screen.getByRole('combobox', { name: 'Search or run a command' })
    expect(box.getAttribute('aria-controls')).toBe('palette-results')
    expect(screen.getByRole('listbox', { name: 'Results' })).toBeTruthy()
    const selected = screen.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true')
    expect(selected).toHaveLength(1)
    expect(box.getAttribute('aria-activedescendant')).toBe(selected[0].id)
  })

  it('closes on Escape', async () => {
    const ctx = await openPalette()
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    expect(ctx.store.paletteOpen).toBe(false)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

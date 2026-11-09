import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Worktree } from '../../client/types'
import { bootWorkspace, freshClient } from '../../test/boot'
import { task, user } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const wt = (path: string, name: string, main = false): Worktree => ({ path, name, branch: name, head: 'abc', main })
const MAIN = wt('/repo', 'main', true)
const LOGIN = wt('/repo.worktrees/login', 'login')

async function openFinder(opts: { files?: string[]; editors?: { id: 'vscode' | 'cursor'; name: string; installed: boolean }[] } = {}) {
  localStorage.clear()
  const client = await freshClient()
  client.worktrees.stored = [MAIN, LOGIN]
  client.git.listFiles.mockResolvedValue({ files: opts.files ?? ['src/app.ts', 'README.md'], truncated: false })
  if (opts.editors) client.editors.list.mockResolvedValue(opts.editors)
  const overlays = async () => {
    const { Overlays } = await import('./Overlays')
    return <Overlays />
  }
  const ctx = await bootWorkspace({ users: [user('user-1', 'Fran')], tasks: [task('t1', { title: 'Fix login bug' })] }, overlays, { client })
  const { terminal } = await import('../../store/terminal')
  const { worktrees } = await import('../../store/worktrees')
  await act(async () => { await worktrees.read() })
  await act(async () => ctx.store.dispatch({ type: 'set-finder', open: true }))
  return Object.assign(ctx, { terminal })
}

const options = () => screen.getAllByRole('option').map((o) => o.textContent)

describe('finder', () => {
  afterEach(() => vi.useRealTimers())

  it('⌘P opens it, also from a text field', async () => {
    const ctx = await openFinder()
    await act(async () => ctx.store.dispatch({ type: 'set-finder', open: false }))
    expect(screen.queryByRole('dialog', { name: 'Finder' })).toBeNull()
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    fireEvent.keyDown(input, { key: 'p', code: 'KeyP', metaKey: true })
    expect(await screen.findByRole('dialog', { name: 'Finder' })).toBeTruthy()
    input.remove()
  })

  it('groups results by kind', async () => {
    const { terminal } = await openFinder()
    await act(async () => { await terminal.openTab('claude', 80, 24, undefined, undefined, '/repo') })
    await screen.findByRole('option', { name: 'src/app.ts' })
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Tasks', 'Tabs', 'Worktrees', 'Files'])
    expect(screen.getByRole('option', { name: 'Fix login bug' })).toBeTruthy()
  })

  it('a tab of another worktree switches worktree and tab', async () => {
    const { terminal } = await openFinder()
    await act(async () => {
      await terminal.openTab('claude', 80, 24, undefined, undefined, '/repo.worktrees/login')
      await terminal.openTab('codex', 80, 24, undefined, undefined, '/repo')
    })
    expect(terminal.getState().selected).toBe('/repo')
    fireEvent.click(await screen.findByRole('option', { name: /Claude Code · login/ }))
    expect(terminal.getState().selected).toBe('/repo.worktrees/login')
    expect(terminal.getState().activeId).toBe(terminal.getState().tabs[0].id)
  })

  it('selecting a worktree switches to it and reveals Desk', async () => {
    const { terminal } = await openFinder()
    const reveal = terminal.getState().reveal
    fireEvent.click(await screen.findByRole('option', { name: /^login/ }))
    expect(terminal.getState().selected).toBe('/repo.worktrees/login')
    expect(terminal.getState().reveal).toBeGreaterThan(reveal)
  })

  it('files come from the selected worktree and open in the editor', async () => {
    const { client } = await openFinder()
    fireEvent.click(await screen.findByRole('option', { name: 'src/app.ts' }))
    expect(client.editors.open).toHaveBeenCalledWith('vscode', 'src/app.ts')
  })

  it('right after switching worktree it lists the new one, never the old', async () => {
    const ctx = await openFinder()
    await act(async () => ctx.store.dispatch({ type: 'set-finder', open: false }))
    let release: () => void = () => {}
    ctx.client.worktrees.select.mockImplementation(() => new Promise<void>((resolve) => { release = resolve }))
    ctx.client.git.listFiles.mockClear()
    await act(async () => {
      ctx.terminal.selectWorktree('/repo.worktrees/login')
    })
    await act(async () => ctx.store.dispatch({ type: 'set-finder', open: true }))
    await act(async () => {})
    expect(ctx.client.worktrees.select).toHaveBeenCalledWith('ws-1', '/repo.worktrees/login')
    expect(ctx.client.git.listFiles).not.toHaveBeenCalled()
    await act(async () => release())
    await waitFor(() => expect(ctx.client.git.listFiles).toHaveBeenCalledTimes(1))
  })

  it('without an editor the files row leads to Settings', async () => {
    const ctx = await openFinder({ editors: [{ id: 'vscode', name: 'Visual Studio Code', installed: false }] })
    fireEvent.click(await screen.findByRole('option', { name: 'No editor found · Choose one in Settings' }))
    await waitFor(() => expect(ctx.store.view).toBe('settings'))
    expect(ctx.store.settingsSection).toBe('editor')
    expect(ctx.store.finderOpen).toBe(false)
  })

  it('Enter runs the highlighted result', async () => {
    const ctx = await openFinder()
    await screen.findByRole('option', { name: 'src/app.ts' })
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'fix bug' } })
    expect(options()).toEqual(['Fix login bug'])
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(ctx.store.taskId).toBe('t1'))
    expect(ctx.store.view).toBe('tasks')
  })

  it('opening the palette closes the finder', async () => {
    const ctx = await openFinder()
    await act(async () => ctx.store.dispatch({ type: 'set-palette', open: true }))
    await waitFor(() => expect(ctx.store.paletteOpen).toBe(true))
    expect(ctx.store.finderOpen).toBe(false)
    await act(async () => ctx.store.dispatch({ type: 'set-finder', open: true }))
    await waitFor(() => expect(ctx.store.finderOpen).toBe(true))
    expect(ctx.store.paletteOpen).toBe(false)
  })
})

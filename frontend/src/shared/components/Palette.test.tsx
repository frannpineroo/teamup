import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as files from '../../lib/files'
import { bootWorkspace, freshClient } from '../../test/boot'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
vi.mock('../../lib/files', async (orig) => {
  const actual = await orig<typeof import('../../lib/files')>()
  return { ...actual, walkFiles: vi.fn(actual.walkFiles) }
})

const tree = (n: number) => ({
  name: '',
  path: '',
  kind: 'dir' as const,
  children: Array.from({ length: n }, (_, i) => ({ name: `file${i}.ts`, path: `src/file${i}.ts`, kind: 'file' as const })),
})

async function openPalette(fileCount = 3) {
  const client = await freshClient()
  client.git.tree.mockResolvedValue(tree(fileCount))
  const overlays = async () => {
    const { Overlays } = await import('./Overlays')
    return <Overlays />
  }
  const ctx = await bootWorkspace({}, overlays, { client })
  // The tree loads after boot; wait until the workspace has it before opening.
  await vi.waitFor(() => expect(ctx.store.workspace.files.children?.length).toBe(fileCount))
  vi.mocked(files.walkFiles).mockClear()
  await act(async () => ctx.store.dispatch({ type: 'set-palette', open: true }))
  return ctx
}

describe('command palette (7.15)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders only the visible results for a repository with thousands of files', async () => {
    await openPalette(5000)
    const rows = document.querySelectorAll('.palette-list .vrow').length
    expect(rows).toBeGreaterThan(0)
    expect(rows).toBeLessThan(60)
    expect(screen.getByText('Create task')).toBeTruthy()
    expect(screen.queryByText('file4999.ts')).toBeNull()
  })

  it('indexes the files once when it opens, not on every keystroke or render', async () => {
    await openPalette(50)
    const input = screen.getByPlaceholderText('Search or run a command')
    fireEvent.change(input, { target: { value: 'file1' } })
    fireEvent.change(input, { target: { value: 'file12' } })
    expect(files.walkFiles).toHaveBeenCalledTimes(1)
  })

  it('waits for the query to settle before filtering', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await openPalette(3)
    const input = screen.getByPlaceholderText('Search or run a command')
    fireEvent.change(input, { target: { value: 'file1' } })
    expect(screen.getByText('Create task')).toBeTruthy()
    await act(async () => {
      vi.advanceTimersByTime(200)
    })
    expect(screen.queryByText('Create task')).toBeNull()
    expect(screen.getByText('file1.ts')).toBeTruthy()
  })

  it('runs the highlighted command with the keyboard', async () => {
    const ctx = await openPalette(3)
    const input = screen.getByPlaceholderText('Search or run a command')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(ctx.store.prompt).toBe('assign-person')
  })

  it('says when nothing matches', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await openPalette(3)
    fireEvent.change(screen.getByPlaceholderText('Search or run a command'), { target: { value: 'zzzz-nothing' } })
    await act(async () => {
      vi.advanceTimersByTime(200)
    })
    expect(screen.getByText('No matches')).toBeTruthy()
  })

  it('is an accessible dialog: named, with a combobox over a listbox of options', async () => {
    await openPalette(3)
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeTruthy()
    const box = screen.getByRole('combobox', { name: 'Search or run a command' })
    expect(box.getAttribute('aria-controls')).toBe('palette-results')
    expect(screen.getByRole('listbox', { name: 'Results' })).toBeTruthy()
    const selected = screen.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true')
    expect(selected).toHaveLength(1)
    expect(box.getAttribute('aria-activedescendant')).toBe(selected[0].id)
  })

  it('closes on Escape', async () => {
    const ctx = await openPalette(3)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    expect(ctx.store.paletteOpen).toBe(false)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('terminal commands (6a)', () => {
  it('offers a new terminal for each installed CLI and a shell, and opens it', async () => {
    const ctx = await openPalette()
    await screen.findByText('New terminal: Claude Code')
    expect(screen.getByText('New terminal: Shell')).toBeTruthy()
    expect(screen.queryByText('New terminal: Codex')).toBeNull() // not installed
    fireEvent.click(screen.getByText('New terminal: Claude Code'))
    const { terminal } = await import('../../store/terminal')
    await vi.waitFor(() => expect(terminal.getState().tabs[0]?.cli).toBe('claude'))
    expect(ctx.store.paletteOpen).toBe(false)
  })

  it('offers nothing for the terminal where it is not supported', async () => {
    const client = await freshClient()
    client.terminal.supported.mockResolvedValue(false)
    const overlays = async () => {
      const { Overlays } = await import('./Overlays')
      return <Overlays />
    }
    const ctx = await bootWorkspace({}, overlays, { client })
    await act(async () => ctx.store.dispatch({ type: 'set-palette', open: true }))
    await act(async () => {})
    expect(screen.queryByText('New terminal: Shell')).toBeNull()
  })
})

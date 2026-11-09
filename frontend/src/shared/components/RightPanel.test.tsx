import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../client/types'
import { bootWorkspace, freshClient } from '../../test/boot'
import type { FakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

beforeEach(() => localStorage.clear())

async function project() {
  const [{ RightPanel }, { FileView }] = await Promise.all([import('./RightPanel'), import('../../views/FileView')])
  return (
    <>
      <RightPanel />
      <FileView />
    </>
  )
}

const openTab = (name: 'Files' | 'Git') => fireEvent.click(screen.getByRole('tab', { name }))

/** Opens a closed folder in the tree. */
async function expand(name: RegExp) {
  const dir = await screen.findByRole('button', { name })
  if (dir.getAttribute('aria-expanded') === 'false') fireEvent.click(dir)
}

/** A file button in the tree; the Changes panel repeats the paths. */
async function findTreeButton(name: RegExp) {
  await screen.findAllByRole('button', { name })
  const found = screen.getAllByRole('button', { name }).find((b) => !b.closest('.changes-panel'))
  if (!found) throw new Error(`no tree button for ${name}`)
  return found
}

/** Boots with the fake client prepared by `prepare` before the provider mounts. */
async function bootWith(prepare: (client: FakeClient) => void) {
  const client = await freshClient()
  prepare(client)
  return bootWorkspace({}, project, { client })
}

const unlinked = { path: '', state: 'none' as const, branch: '' }

describe('Right panel link screen', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the link screen and loads no tree when no folder is linked', async () => {
    const { client } = await bootWith((c) => c.git.folder.mockResolvedValue(unlinked))
    expect(await screen.findByText('Link this project to your local repository')).toBeTruthy()
    expect(client.git.tree).not.toHaveBeenCalled()
  })

  it('links an existing folder picked in the dialog and then loads the tree', async () => {
    const { client } = await bootWith((c) => {
      c.git.folder.mockResolvedValue(unlinked)
      c.git.pickFolder.mockResolvedValue('/code/app')
    })
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Use an existing folder' })))
    expect(client.git.link).toHaveBeenCalledWith('/code/app')
    await waitFor(() => expect(client.git.tree).toHaveBeenCalled())
    expect(screen.queryByText('Link this project to your local repository')).toBeNull()
  })

  it('does nothing when the dialog is cancelled', async () => {
    const { client } = await bootWith((c) => c.git.folder.mockResolvedValue(unlinked))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Use an existing folder' })))
    expect(client.git.link).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('explains a folder that is not a repository', async () => {
    await bootWith((c) => {
      c.git.folder.mockResolvedValue(unlinked)
      c.git.pickFolder.mockResolvedValue('/tmp/plain')
      c.git.link.mockRejectedValue(new ApiError('not_a_repo', 'that folder is not a git repository'))
    })
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Use an existing folder' })))
    expect((await screen.findByRole('alert')).textContent).toContain('That folder is not a git repository.')
  })

  it('clones the typed URL into the picked folder', async () => {
    const { client } = await bootWith((c) => {
      c.git.folder.mockResolvedValue(unlinked)
      c.git.pickFolder.mockResolvedValue('/code')
    })
    const choose = await screen.findByRole('button', { name: 'Choose where to clone…' })
    expect(choose).toHaveProperty('disabled', true)
    fireEvent.change(screen.getByPlaceholderText('https://github.com/org/repo.git'), { target: { value: ' https://github.com/org/app.git ' } })
    await act(async () => fireEvent.click(choose))
    expect(client.git.clone).toHaveBeenCalledWith('https://github.com/org/app.git', '/code')
    await waitFor(() => expect(client.git.tree).toHaveBeenCalled())
  })

  it('shows why a clone failed', async () => {
    await bootWith((c) => {
      c.git.folder.mockResolvedValue(unlinked)
      c.git.pickFolder.mockResolvedValue('/code')
      c.git.clone
        .mockRejectedValueOnce(new ApiError('git_missing', 'git is not installed'))
        .mockRejectedValueOnce(new ApiError('clone_failed', 'Repository not found.'))
    })
    fireEvent.change(await screen.findByPlaceholderText('https://github.com/org/repo.git'), { target: { value: 'https://github.com/org/app.git' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Choose where to clone…' })))
    expect((await screen.findByRole('alert')).textContent).toContain('Install Git to clone from teamup.')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Choose where to clone…' })))
    expect((await screen.findByRole('alert')).textContent).toContain('Repository not found.')
  })

  it('says when the linked folder is missing', async () => {
    await bootWith((c) => c.git.folder.mockResolvedValue({ path: '/code/app', state: 'missing', branch: '' }))
    expect(await screen.findByText('The linked folder is missing.')).toBeTruthy()
  })
})

const tree = {
  name: '',
  path: '',
  kind: 'dir' as const,
  children: [
    {
      name: 'src',
      path: 'src',
      kind: 'dir' as const,
      children: [
        { name: 'a.ts', path: 'src/a.ts', kind: 'file' as const },
        { name: 'b.ts', path: 'src/b.ts', kind: 'file' as const },
        { name: 'c.ts', path: 'src/c.ts', kind: 'file' as const },
      ],
    },
  ],
}

describe('Right panel with a linked folder', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function linked(c: FakeClient) {
    c.git.folder.mockResolvedValue({ path: '/code/app', state: 'linked', branch: 'feature-x' })
    c.git.tree.mockResolvedValue(tree)
    c.git.status.mockResolvedValue({
      staged: [],
      unstaged: [],
      untracked: [],
      changes: [
        { path: 'old.ts', kind: 'deleted' },
        { path: 'src/a.ts', kind: 'modified' },
        { path: 'src/b.ts', kind: 'added' },
      ],
    })
  }

  it('marks changed files, dots folders with changes and strikes deleted ones in the tree', async () => {
    await bootWith(linked)
    await waitFor(() => expect(document.querySelector('.tree-dot')).not.toBeNull())
    await expand(/^src/)
    const a = await findTreeButton(/a\.ts/)
    await waitFor(() => expect(a.textContent).toContain('M'))
    expect((await findTreeButton(/b\.ts/)).textContent).toContain('A')
    expect(screen.getByRole('button', { name: /c\.ts/ }).textContent).toBe('c.ts')
    const old = await findTreeButton(/old\.ts/)
    expect(old.textContent).toContain('D')
    expect(old.className).toContain('deleted')
  })

  it('folders start closed, except the root', async () => {
    await bootWith(linked)
    const src = await screen.findByRole('button', { name: /^src/ })
    expect(src.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: /a\.ts/ })).toBeNull()
  })

  it('opens a deleted file with its diff only', async () => {
    const { client } = await bootWith((c) => {
      linked(c)
      c.git.diff.mockResolvedValue([{ type: 'del', text: 'gone' }])
    })
    const old = await findTreeButton(/old\.ts/)
    await act(async () => fireEvent.click(old))
    expect(client.git.file).not.toHaveBeenCalledWith('old.ts')
    expect(await screen.findByText('gone')).toBeTruthy()
    expect(screen.getByText('Deleted in your working copy.')).toBeTruthy()
  })

  it('shows the branch and reloads on window focus', async () => {
    const { client } = await bootWith(linked)
    await screen.findByRole('tab', { name: 'Files' })
    openTab('Git')
    expect(await screen.findByText('feature-x')).toBeTruthy()
    openTab('Files')
    const folders = client.git.folder.mock.calls.length
    const statuses = client.git.status.mock.calls.length
    await act(async () => window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(client.git.folder.mock.calls.length).toBe(folders + 1))
    await waitFor(() => expect(client.git.status.mock.calls.length).toBe(statuses + 1))
  })

  it('uses compact icon tabs without manual file actions', async () => {
    await bootWith(linked)
    for (const name of ['Files', 'Git']) {
      const tab = await screen.findByRole('tab', { name })
      expect(tab.querySelector('svg')).toBeTruthy()
      expect(tab.getAttribute('title')).toBe(name)
      expect(tab.textContent?.trim()).toBe('')
    }
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Relink folder' })).toBeNull()
    expect(document.querySelector('.tree-row button')?.textContent?.trim()).not.toBe('▾')
  })

  it('a focus reload keeps the tree and the open file on screen while it refreshes', async () => {
    const { client } = await bootWith(linked)
    await expand(/^src/)
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: /c\.ts/ })))
    await waitFor(() => expect(screen.queryAllByRole('status')).toHaveLength(0))
    // The next reads never answer: whatever is on screen must stay.
    client.git.tree.mockReturnValue(new Promise(() => {}))
    client.git.file.mockReturnValue(new Promise(() => {}))
    client.git.diff.mockReturnValue(new Promise(() => {}))
    await act(async () => window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(client.git.tree.mock.calls.length).toBeGreaterThan(1))
    expect(screen.queryAllByRole('status')).toHaveLength(0)
    expect(screen.getByRole('button', { name: /c\.ts/ })).toBeTruthy()
    expect(document.querySelector('.file-head .mute')?.textContent).toBe('src/c.ts')
  })

  it('an open file deleted outside teamup shows as deleted after the focus reload', async () => {
    const { client } = await bootWith(linked)
    await expand(/^src/)
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: /c\.ts/ })))
    await waitFor(() => expect(client.git.file).toHaveBeenCalledWith('src/c.ts'))
    client.git.status.mockResolvedValue({
      staged: [],
      unstaged: [],
      untracked: [],
      changes: [{ path: 'src/c.ts', kind: 'deleted' }],
    })
    client.git.file.mockClear()
    client.git.file.mockRejectedValue(new ApiError('not_found', 'not found'))
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(await screen.findByText('Deleted in your working copy.')).toBeTruthy()
    expect(client.git.file).not.toHaveBeenCalled()
  })

  it('a not_linked answer switches to the missing-folder screen', async () => {
    await bootWith((c) => {
      linked(c)
      c.git.tree.mockRejectedValue(new ApiError('not_linked', 'no folder is linked to this workspace'))
    })
    expect(await screen.findByText('The linked folder is missing.')).toBeTruthy()
  })
})

describe('Files tree virtualization (7.12)', () => {
  const big = {
    name: '',
    path: '',
    kind: 'dir' as const,
    children: [
      {
        name: 'src',
        path: 'src',
        kind: 'dir' as const,
        children: Array.from({ length: 20000 }, (_, i) => ({ name: `f${i}.ts`, path: `src/f${i}.ts`, kind: 'file' as const })),
      },
    ],
  }

  it('renders only the rows near the viewport for a repository with tens of thousands of files', async () => {
    await bootWith((c) => {
      c.git.folder.mockResolvedValue({ path: '/code/app', state: 'linked', branch: 'main' })
      c.git.tree.mockResolvedValue(big)
    })
    await expand(/^src/)
    await screen.findByText('f0.ts')
    const rendered = document.querySelectorAll('.tree-row').length
    expect(rendered).toBeGreaterThan(0)
    expect(rendered).toBeLessThan(80)
    expect(screen.queryByText('f19999.ts')).toBeNull()
  })

  it('collapses and expands a directory', async () => {
    await bootWith((c) => {
      c.git.folder.mockResolvedValue({ path: '/code/app', state: 'linked', branch: 'main' })
      c.git.tree.mockResolvedValue(tree)
    })
    const src = await screen.findByRole('button', { name: /src/ })
    expect(src.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(src)
    expect(screen.getByText('a.ts')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /src/ }))
    expect(screen.queryByText('a.ts')).toBeNull()
  })
})

describe('Git tab actions (6b)', () => {
  it('commits the picked changes from the Changes panel', async () => {
    const ctx = await bootWith((c) => {
      c.git.status.mockResolvedValue({ staged: [], unstaged: [], untracked: [], changes: [
        { path: 'src/a.ts', kind: 'modified' },
        { path: 'src/b.ts', kind: 'modified' },
      ] })
    })
    await screen.findByRole('tab', { name: 'Git' })
    openTab('Git')
    await screen.findByText('Changes (2)')
    fireEvent.click(screen.getByRole('checkbox', { name: 'src/b.ts' }))
    fireEvent.change(screen.getByPlaceholderText('Message'), { target: { value: 'Fix a' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Commit' })))
    expect(ctx.client.git.commit).toHaveBeenCalledWith(['src/a.ts'], 'Fix a')
    await waitFor(() => expect(ctx.store.toasts.map((x) => x.text)).toContain('Committed 1 file'))
  })

  it('shows the diverged banner and opens the terminal from it', async () => {
    const ctx = await bootWith((c) => {
      c.git.sync.mockResolvedValue({ upstream: 'origin/main', ahead: 1, behind: 1, detached: false, hasRemote: true })
      c.git.pull.mockRejectedValue(new ApiError('diverged', 'Not possible to fast-forward, aborting.'))
    })
    await screen.findByRole('tab', { name: 'Git' })
    openTab('Git')
    await screen.findByText('↑1 ↓1')
    fireEvent.click(screen.getByRole('button', { name: 'More git actions' }))
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: /Pull/ })))
    expect(await screen.findByText('Your branch and its upstream have diverged. Resolve it in the terminal.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open terminal' }))
    const { terminal } = await import('../../store/terminal')
    await waitFor(() => expect(terminal.getState().tabs).toHaveLength(1))
    expect(ctx.client.terminal.open).toHaveBeenCalledWith('', '', 80, 24, undefined)
  })

  it('switches branch from the picker', async () => {
    const ctx = await bootWith(() => {})
    await screen.findByRole('tab', { name: 'Git' })
    openTab('Git')
    fireEvent.click(await screen.findByRole('button', { name: 'main' }))
    const develop = await screen.findByRole('menuitem', { name: /develop/ })
    await act(async () => fireEvent.click(develop))
    expect(ctx.client.git.checkout).toHaveBeenCalledWith('develop')
    await waitFor(() => expect(ctx.store.toasts.map((x) => x.text)).toContain('Switched to develop'))
  })
})

describe('Right panel tabs', () => {
  it('has Files and Git tabs, Files first, and remembers the last one', async () => {
    await bootWith(() => {})
    const files = await screen.findByRole('tab', { name: 'Files' })
    expect(screen.getByRole('tablist', { name: 'Panel' })).toBeTruthy()
    expect(files.getAttribute('aria-selected')).toBe('true')
    openTab('Git')
    expect(screen.getByRole('tab', { name: 'Git' }).getAttribute('aria-selected')).toBe('true')
    expect(localStorage.getItem('teamup.rightTab')).toBe('git')
  })

  it('opens on the tab picked last time', async () => {
    localStorage.setItem('teamup.rightTab', 'git')
    await bootWith(() => {})
    expect((await screen.findByRole('tab', { name: 'Git' })).getAttribute('aria-selected')).toBe('true')
  })

  it('shows the link screen in the Git tab too', async () => {
    await bootWith((c) => c.git.folder.mockResolvedValue(unlinked))
    await screen.findByText('Link this project to your local repository')
    openTab('Git')
    expect(screen.getByText('Link this project to your local repository')).toBeTruthy()
  })
})

it('the Sessions tab is remembered and does not require linking a folder', async () => {
  localStorage.setItem('teamup.rightTab', 'sessions')
  const { client } = await bootWith((c) => c.git.folder.mockResolvedValue(unlinked))
  expect((await screen.findByRole('tab', { name: 'Sessions' })).getAttribute('aria-selected')).toBe('true')
  await waitFor(() => expect(client.agentSessions.list).toHaveBeenCalled())
  expect(screen.queryByText('Link this project to your local repository')).toBeNull()
})

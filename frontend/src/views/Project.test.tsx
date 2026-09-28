import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../client/types'
import { bootWorkspace, freshClient } from '../test/boot'
import type { FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function project() {
  const { Project } = await import('./Project')
  return <Project />
}

/** Boots with the fake client prepared by `prepare` before the provider mounts. */
async function bootWith(prepare: (client: FakeClient) => void) {
  const client = await freshClient()
  prepare(client)
  return bootWorkspace({}, project, { client })
}

const unlinked = { path: '', state: 'none' as const, branch: '' }

describe('Project link screen', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the link screen and loads no tree when no folder is linked', async () => {
    const { client } = await bootWith((c) => c.git.folder.mockResolvedValue(unlinked))
    expect(await screen.findByText('Link this workspace to your local repository')).toBeTruthy()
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
    expect(screen.queryByText('Link this workspace to your local repository')).toBeNull()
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

describe('Project with a linked folder', () => {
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

  it('marks changed files and lists deleted ones', async () => {
    await bootWith(linked)
    const a = await screen.findByRole('button', { name: /a\.ts/ })
    await waitFor(() => expect(a.textContent).toContain('M'))
    expect(screen.getByRole('button', { name: /b\.ts/ }).textContent).toContain('A')
    expect(screen.getByRole('button', { name: /c\.ts/ }).textContent).toBe('c.ts')
    expect(screen.getByText('Deleted')).toBeTruthy()
    expect(screen.getByRole('button', { name: /old\.ts/ }).textContent).toContain('D')
  })

  it('opens a deleted file with its diff only', async () => {
    const { client } = await bootWith((c) => {
      linked(c)
      c.git.diff.mockResolvedValue([{ type: 'del', text: 'gone' }])
    })
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: /old\.ts/ })))
    expect(client.git.file).not.toHaveBeenCalledWith('old.ts')
    expect(await screen.findByText('gone')).toBeTruthy()
    expect(screen.getByText('Deleted in your working copy.')).toBeTruthy()
  })

  it('shows the branch and reloads on Refresh and on window focus', async () => {
    const { client } = await bootWith(linked)
    expect(await screen.findByText('feature-x')).toBeTruthy()
    const folders = client.git.folder.mock.calls.length
    const statuses = client.git.status.mock.calls.length
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' })))
    await waitFor(() => expect(client.git.folder.mock.calls.length).toBe(folders + 1))
    await act(async () => window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(client.git.folder.mock.calls.length).toBe(folders + 2))
    await waitFor(() => expect(client.git.status.mock.calls.length).toBe(statuses + 2))
  })

  it('Change folder returns to the link screen, and Cancel comes back', async () => {
    await bootWith(linked)
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Change folder' })))
    expect(screen.getByText('Link this workspace to your local repository')).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })))
    expect(await screen.findByText('feature-x')).toBeTruthy()
  })

  it('a focus reload keeps the tree and the open file on screen while it refreshes', async () => {
    const { client } = await bootWith(linked)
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
    expect(document.querySelector('.code-view header strong')?.textContent).toBe('src/c.ts')
  })

  it('an open file deleted outside teamup shows as deleted after the focus reload', async () => {
    const { client } = await bootWith(linked)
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

describe('Project tree virtualization (7.12)', () => {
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
    expect(src.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('a.ts')).toBeTruthy()
    fireEvent.click(src)
    expect(screen.queryByText('a.ts')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /src/ }))
    expect(screen.getByText('a.ts')).toBeTruthy()
  })
})

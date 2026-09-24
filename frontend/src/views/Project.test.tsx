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

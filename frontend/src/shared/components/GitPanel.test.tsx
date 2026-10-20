import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../../test/boot'
import { pullRequest, task } from '../../test/builders'
import type { FakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

beforeEach(() => localStorage.clear())

async function panel() {
  const { GitPanel } = await import('./GitPanel')
  return <GitPanel branch="main" />
}

async function bootWith(prepare: (client: FakeClient) => void) {
  const client = await freshClient()
  client.git.folder.mockResolvedValue({ path: '/code/app', state: 'linked', branch: 'main' })
  prepare(client)
  return bootWorkspace({}, panel, { client })
}

const changed = { staged: [], unstaged: [], untracked: [], changes: [{ path: 'a.ts', kind: 'modified' as const }] }
const sync = (s: object) => ({ upstream: 'origin/main', ahead: 0, behind: 0, detached: false, hasRemote: true, ...s })

describe('GitPanel', () => {
  it('commits the picked files with the message and clears it', async () => {
    const ctx = await bootWith((c) => c.git.status.mockResolvedValue(changed))
    await screen.findByText('Changes (1)')
    const message = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement
    fireEvent.change(message, { target: { value: 'fix' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Commit' })))
    expect(ctx.client.git.commit).toHaveBeenCalledWith(['a.ts'], 'fix')
    await waitFor(() => expect(message.value).toBe(''))
  })

  it('suggests Push when ahead and nothing is changed', async () => {
    const ctx = await bootWith((c) => c.git.sync.mockResolvedValue(sync({ ahead: 1 })))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Push' })))
    expect(ctx.client.git.push).toHaveBeenCalled()
  })

  it('Commit & Push commits and then pushes', async () => {
    const ctx = await bootWith((c) => {
      c.git.status.mockResolvedValue(changed)
      c.git.sync.mockResolvedValue(sync({ ahead: 1 }))
    })
    await screen.findByText('Changes (1)')
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'fix' } })
    fireEvent.click(screen.getByRole('button', { name: 'More git actions' }))
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: /Commit & Push/ })))
    await waitFor(() => expect(ctx.client.git.push).toHaveBeenCalled())
    expect(ctx.client.git.commit).toHaveBeenCalledWith(['a.ts'], 'fix')
  })
})

describe('GitPanel Open PR (fase 12)', () => {
  async function onFeat(tasks: ReturnType<typeof task>[]) {
    const client = await freshClient()
    client.git.folder.mockResolvedValue({ path: '/code/app', state: 'linked', branch: 'feat' })
    client.git.sync.mockResolvedValue(sync({ upstream: 'origin/feat' }))
    const { GitPanel } = await import('./GitPanel')
    return bootWorkspace({ tasks }, <GitPanel branch="feat" />, { client })
  }

  it('the header Open PR opens the dialog for the task on the branch', async () => {
    await onFeat([task('t1', { title: 'Login', branch: 'feat' })])
    fireEvent.click(await screen.findByRole('button', { name: 'Open PR' }))
    expect(await screen.findByRole('dialog', { name: 'Open PR' })).toBeTruthy()
  })

  it('without a task on the branch the menu item says why', async () => {
    await onFeat([])
    fireEvent.click(await screen.findByRole('button', { name: 'More git actions' }))
    const item = screen.getByRole('menuitem', { name: /Open PR/ })
    expect(item.textContent).toContain('Not a task branch')
  })
})


it('uses a section heading with a count for pull requests', async () => {
  await bootWorkspace({ pullRequests: [pullRequest('pr1')] }, panel)
  const heading = screen.getByText('Pull requests')
  expect(heading.classList.contains('section-head')).toBe(true)
  expect(heading.querySelector('.count')?.textContent).toBe('1')
  expect(screen.queryByRole('heading', { name: 'Pull requests' })).toBeNull()
})

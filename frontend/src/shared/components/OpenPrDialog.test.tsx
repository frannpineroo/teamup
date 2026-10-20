import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../client/types'
import { bootWorkspace, freshClient } from '../../test/boot'
import { task } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

async function open(prep?: (c: Awaited<ReturnType<typeof freshClient>>) => void) {
  const client = await freshClient()
  prep?.(client)
  const booted = await bootWorkspace(
    { tasks: [task('t1', { title: 'Login', branch: 'feat' })] },
    async () => {
      const { OpenPrDialog } = await import('./OpenPrDialog')
      const { useWorkspace } = await import('../../store/workspace')
      function Host() {
        const { workspace } = useWorkspace()
        return <OpenPrDialog task={workspace.tasks[0]} onClose={() => {}} />
      }
      return <Host />
    },
    { client },
  )
  return booted
}

describe('OpenPrDialog', () => {
  it('fetches, proposes the default base and opens the PR with the head from origin', async () => {
    const { client } = await open()
    await screen.findByText('feat → main')
    expect(client.git.fetch).toHaveBeenCalled()
    expect(client.git.compare).toHaveBeenLastCalledWith('main', 'feat')
    expect((screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).toBe('Login')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Create as draft' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Open PR' }))
    const ops = client.mutated.at(-1)!
    expect(ops[0]).toMatchObject({ op: 'pr.create', payload: { taskId: 't1', title: 'Login', branch: 'feat', base: 'main', headSha: 'a'.repeat(40), draft: true } })
  })

  it('offers Push when the branch is not on origin', async () => {
    const { client } = await open((c) => {
      c.git.folder.mockResolvedValue({ path: '/repo', state: 'linked', branch: 'feat' })
      c.git.compare.mockRejectedValueOnce(new ApiError('branch_not_pushed', 'the branch is not on origin'))
    })
    await screen.findByText('Branch not on origin')
    expect((screen.getByRole('button', { name: 'Open PR' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Push' }))
    await vi.waitFor(() => expect(client.git.push).toHaveBeenCalled())
    await vi.waitFor(() => expect((screen.getByRole('button', { name: 'Open PR' }) as HTMLButtonElement).disabled).toBe(false))
  })

  it('explains a base that is not on origin', async () => {
    await open((c) => c.git.compare.mockRejectedValueOnce(new ApiError('unknown_ref', 'the base branch is not on origin')))
    await screen.findByText('Base branch not on origin')
  })

  it('refuses a branch with no commits ahead of the base', async () => {
    await open((c) => c.git.compare.mockResolvedValueOnce({ mergeBase: 'a'.repeat(40), headSha: 'a'.repeat(40), files: [] }))
    await screen.findByText('No commits ahead of main')
    expect((screen.getByRole('button', { name: 'Open PR' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

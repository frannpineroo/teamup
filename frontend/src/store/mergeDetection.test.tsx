import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import { pullRequest, task } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

describe('merge detection', () => {
  it('after a fetch, a merged PR is marked with fixed op ids', async () => {
    const client = await freshClient()
    client.git.isMerged.mockImplementation(async (sha: string) => sha === 'a'.repeat(40))
    await bootWorkspace(
      { tasks: [task('t1', { status: 'review' })], pullRequests: [pullRequest('pr-1', { taskId: 't1' }), pullRequest('pr-2', { number: 2, headSha: 'b'.repeat(40) })] },
      async () => {
        const { GitPanel } = await import('../shared/components/GitPanel')
        return <GitPanel branch="main" />
      },
      { client },
    )
    // The header's icon button; the split action can also read Fetch.
    const fetch = (await screen.findAllByRole('button', { name: 'Fetch' })).find((b) => b.title === 'Fetch') as HTMLButtonElement
    await vi.waitFor(() => expect(fetch.disabled).toBe(false))
    fireEvent.click(fetch)
    await vi.waitFor(() => expect(client.mutated.flat().map((o) => o.id)).toContain('pr-merged-pr-1'))
    const ids = client.mutated.flat().map((o) => o.id)
    expect(ids).toContain('pr-merged-pr-1-task')
    expect(ids.some((id) => id.startsWith('pr-merged-pr-2'))).toBe(false)
  })
})

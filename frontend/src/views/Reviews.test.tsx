import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../client/types'
import { bootWorkspace, freshClient } from '../test/boot'
import { pullRequest, task, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const A = 'a'.repeat(40)
const OLD = 'c'.repeat(40)

async function openReviews(opts: { authorId?: string; messages?: unknown[]; prep?: (c: Awaited<ReturnType<typeof freshClient>>) => void } = {}) {
  const client = await freshClient()
  client.git.diff.mockResolvedValue([
    { type: 'ctx', text: 'const a = 1', oldLine: 4, newLine: 4 },
    { type: 'del', text: 'old()', oldLine: 5, newLine: null },
    { type: 'add', text: 'next()', oldLine: null, newLine: 5 },
  ])
  opts.prep?.(client)
  const booted = await bootWorkspace(
    {
      users: [user('user-1', 'Ana'), user('user-2', 'Bruno')],
      tasks: [task('t1', { seq: 7, title: 'Login', branch: 'feat' })],
      pullRequests: [pullRequest('pr-1', { number: 3, title: 'Login form', taskId: 't1', authorId: opts.authorId ?? 'user-2', branch: 'feat', headSha: A })],
      threads: opts.messages ? [{ id: 'thread-task-t1', workspaceId: 'ws-1', kind: 'task', subjectId: 't1', title: null, visibility: 'team', createdBy: 'user-2', createdAt: '2026-01-01T00:00:00Z' }] : [],
      messages: (opts.messages ?? []) as never[],
    },
    async () => {
      const { default: App } = await import('../App')
      return <App />
    },
    { client },
  )
  await act(() => booted.store.openPr(3))
  return booted
}

/** A diff line's code, which the highlighter splits into tokens. */
const code = (text: string) => (_: string, el: Element | null) => el?.parentElement?.classList.contains('pr-line') === true && el.textContent === text

const msg = (id: string, anchor: object) => ({ id, threadId: 'thread-task-t1', authorId: 'user-2', authorKind: 'user', body: `note ${id}`, createdAt: '2026-01-02T00:00:00Z', editedAt: null, anchor })

describe('Reviews', () => {
  it('lists the PR under Needs your review and shows its files', async () => {
    const { client } = await openReviews()
    const needs = screen.getByRole('region', { name: 'Needs your review · 1' })
    expect(within(needs).getByRole('button', { name: '#3 Login form' })).toBeTruthy()
    expect(await screen.findByText('feat → main')).toBeTruthy()
    expect(client.git.fetch).toHaveBeenCalled()
    expect(client.git.compare).toHaveBeenCalledWith('main', 'feat')
    expect(await screen.findByText(code('next()'))).toBeTruthy()
    expect(client.git.diff).toHaveBeenCalledWith('src/login.ts', 'b'.repeat(40), A)
  })

  it('Approve and Request changes (note required)', async () => {
    const { client } = await openReviews()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(client.mutated.at(-1)![0]).toMatchObject({ op: 'review.decide', payload: { prId: 'pr-1', decision: 'accepted', commitSha: A } })
    fireEvent.click(screen.getByRole('button', { name: 'Request changes' }))
    const dialog = screen.getByRole('dialog', { name: 'Request changes' })
    const send = within(dialog).getByRole('button', { name: 'Request changes' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Note' }), { target: { value: 'rename it' } })
    fireEvent.click(send)
    expect(client.mutated.at(-1)![0]).toMatchObject({ op: 'review.decide', payload: { decision: 'rejected', note: 'rename it' } })
  })

  it('the author gets no Approve, and can convert to draft', async () => {
    const { client } = await openReviews({ authorId: 'user-1' })
    await screen.findByText('feat → main')
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Convert to draft' }))
    expect(client.mutated.at(-1)![0]).toMatchObject({ op: 'pr.update', payload: { state: 'draft' } })
  })

  it('comments on a deleted line anchor to the old side and render under it', async () => {
    const { client } = await openReviews({ messages: [msg('m-old', { filePath: 'src/login.ts', line: 5, side: 'old', commitSha: A })] })
    const del = (await screen.findByText(code('old()'))).closest('.pr-line')!
    expect(del.nextElementSibling?.textContent).toContain('note m-old')
    const add = screen.getByText(code('next()')).closest('.pr-line')!
    expect(add.nextElementSibling?.textContent ?? '').not.toContain('note m-old')
    fireEvent.click(screen.getByRole('button', { name: 'Comment on new line 5' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'why?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    const op = client.mutated.at(-1)!.find((o) => o.op === 'message.create')!
    expect(op.payload).toMatchObject({ threadId: 'thread-task-t1', body: 'why?', anchor: { filePath: 'src/login.ts', line: 5, side: 'new', commitSha: A } })
  })

  it('comments on another head are Outdated', async () => {
    await openReviews({ messages: [msg('m-x', { filePath: 'src/login.ts', line: 2, side: 'new', commitSha: OLD })] })
    const outdated = await screen.findByRole('region', { name: 'Outdated' })
    expect(within(outdated).getByText('note m-x')).toBeTruthy()
    expect(within(outdated).getByText('src/login.ts:2')).toBeTruthy()
  })

  it('explains a branch that is not on origin and new commits on origin', async () => {
    await openReviews({ prep: (c) => c.git.compare.mockRejectedValueOnce(new ApiError('branch_not_pushed', 'x')) })
    expect(await screen.findByText('Branch not on origin')).toBeTruthy()
  })

  it('says when origin has commits the PR does not know yet', async () => {
    await openReviews({ prep: (c) => c.git.compare.mockResolvedValue({ mergeBase: 'b'.repeat(40), headSha: 'd'.repeat(40), files: [] }) })
    expect(await screen.findByText('New commits on origin')).toBeTruthy()
  })

  it('holds decisions while origin has commits the PR does not know yet', async () => {
    await openReviews({ prep: (c) => c.git.compare.mockResolvedValue({ mergeBase: 'b'.repeat(40), headSha: 'd'.repeat(40), files: [] }) })
    await screen.findByText('New commits on origin')
    expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Request changes' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../../test/boot'
import { at, task } from '../../../test/builders'
import type { OrgRole } from '../../../domain/types'

vi.mock('../../../client', async () => (await import('../../../test/fakeClient')).clientMockFactory())

const backend = { id: 'l1', workspaceId: 'ws-1', name: 'Backend', color: 'blue' as const, createdBy: 'user-1', createdAt: at }

async function openLabels(role: OrgRole) {
  const ctx = await bootWorkspace(
    {
      tasks: [task('t1'), task('t2', { seq: 2 })],
      labels: [backend],
      taskLabels: [
        { taskId: 't1', labelId: 'l1' },
        { taskId: 't2', labelId: 'l1' },
      ],
    },
    async () => {
      const { Settings } = await import('../../../views/Settings')
      return <Settings />
    },
    { role },
  )
  await act(async () => ctx.store.dispatch({ type: 'set-settings-section', section: 'labels' }))
  ctx.client.mutated = []
  return ctx
}

describe('Settings → Labels', () => {
  it('a member sees the catalog read-only and can still add one', async () => {
    const ctx = await openLabels('member')
    const row = screen.getByRole('listitem', { name: 'Backend' })
    expect(row.textContent).toContain('2 tasks')
    expect(within(row).queryByRole('button', { name: /Delete/ })).toBeNull()
    expect(within(row).queryByRole('textbox')).toBeNull()
    fireEvent.change(screen.getByLabelText('New label'), { target: { value: 'QA' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(ctx.client.mutated.flat().map((o) => o.op)).toEqual(['label.create'])
  })

  it('an admin renames, recolors and deletes with confirmation', async () => {
    const ctx = await openLabels('admin')
    const row = screen.getByRole('listitem', { name: 'Backend' })
    const name = within(row).getByLabelText('Label name')
    fireEvent.change(name, { target: { value: 'Server' } })
    fireEvent.blur(name)
    await act(async () => ctx.client.echo(ctx.client.mutated.flat()))
    fireEvent.change(within(row).getByLabelText('Label color'), { target: { value: 'green' } })
    fireEvent.click(within(row).getByRole('button', { name: 'Delete Server' }))
    expect(screen.getByText('Remove “Server” from 2 tasks?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(ctx.client.mutated.flat().map((o) => [o.op, o.payload])).toEqual([
      ['label.update', { name: 'Server' }],
      ['label.update', { color: 'green' }],
      ['label.delete', {}],
    ])
  })
})

import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../../test/boot'
import { task } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
const view = async () => { const { DeskEmpty } = await import('./DeskEmpty'); return <DeskEmpty /> }

describe('DeskEmpty', () => {
  it('offers installed CLIs and shell', async () => {
    const client = await freshClient()
    client.terminal.clis.mockResolvedValue({ clis: [{ id: 'claude', name: 'Claude Code', installed: true, installCommand: '' }, { id: 'codex', name: 'Codex', installed: true, installCommand: '' }, { id: 'missing', name: 'Missing', installed: false, installCommand: '' }], failed: false })
    await bootWorkspace({}, view, { client })
    expect(screen.getByRole('heading', { name: 'Open a terminal' })).toBeTruthy()
    expect(screen.getByText('Start an agent CLI or a shell in this project.')).toBeTruthy()
    expect(screen.queryByText(/\?$/)).toBeNull()
    expect((await screen.findByRole('button', { name: 'Claude Code' })).className).toContain('primary')
    expect(screen.queryByRole('button', { name: 'Missing' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Codex' }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenCalledWith('', 'codex', 80, 24, undefined))
    fireEvent.click(screen.getByRole('button', { name: 'Shell' }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenCalledWith('', '', 80, 24, undefined))
  })
  it('hides launch actions without terminal support and pickup without tasks', async () => {
    const client = await freshClient()
    client.terminal.supported.mockResolvedValue(false)
    await bootWorkspace({ tasks: [] }, view, { client })
    expect(screen.queryByRole('button', { name: 'Shell' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Pick up a task' })).toBeNull()
  })
  it('offers work on open tasks involving the viewer', async () => {
    await bootWorkspace({ tasks: [task('t1')], taskAssignees: [{ taskId: 't1', actorId: 'user-1', actorKind: 'user' }] }, view)
    expect(screen.getByRole('region', { name: 'Pick up a task' })).toBeTruthy()
    const action = await screen.findByRole('button', { name: 'Work on this' })
    expect(action.classList.contains('row-action')).toBe(true)
    expect(action.closest('.row')?.getAttribute('tabindex')).toBe('0')
  })
})

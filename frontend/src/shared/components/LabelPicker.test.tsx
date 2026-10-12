import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { at } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const backend = { id: 'l1', workspaceId: 'ws-1', name: 'Backend', color: 'blue' as const, createdBy: 'user-1', createdAt: at }

async function picker(selected: string[] = []) {
  const onAdd = vi.fn()
  const onRemove = vi.fn()
  await bootWorkspace({ labels: [backend] }, async () => {
    const { LabelPicker } = await import('./LabelPicker')
    return <LabelPicker selected={selected} onAdd={onAdd} onRemove={onRemove} />
  })
  return { onAdd, onRemove }
}

describe('LabelPicker', () => {
  it('toggles catalog labels', async () => {
    const { onAdd, onRemove } = await picker(['Backend'])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Backend' }))
    expect(onRemove).toHaveBeenCalledWith('Backend')
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('offers Create only for a name that is not in the catalog', async () => {
    const { onAdd } = await picker()
    const search = screen.getByLabelText('Search labels')
    fireEvent.change(search, { target: { value: 'BACKEND' } })
    expect(screen.queryByRole('button', { name: /Create/ })).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Backend' })).toBeTruthy()
    fireEvent.change(search, { target: { value: 'Docs ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create “Docs”' }))
    expect(onAdd).toHaveBeenCalledWith('Docs')
    expect((search as HTMLInputElement).value).toBe('')
  })

  it('Enter picks the exact match instead of creating', async () => {
    const { onAdd } = await picker()
    const search = screen.getByLabelText('Search labels')
    fireEvent.change(search, { target: { value: 'backend' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onAdd).toHaveBeenCalledWith('Backend')
  })

  it('caps names at 40 characters, so it never offers a name the server rejects', async () => {
    await picker()
    const search = screen.getByLabelText('Search labels') as HTMLInputElement
    expect(search.maxLength).toBe(40)
    fireEvent.change(search, { target: { value: 'a'.repeat(41) } })
    expect(screen.queryByRole('button', { name: /Create/ })).toBeNull()
  })
})

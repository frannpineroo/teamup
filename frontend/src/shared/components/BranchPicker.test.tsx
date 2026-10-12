import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

let fetchFails = false
beforeEach(() => {
  installFakeClient()
  fetchFails = false
})

const sync = { upstream: 'origin/main', ahead: 0, behind: 0, detached: false, hasRemote: true }

async function renderPicker(over: Partial<{ branch: string; detached: boolean; hasRemote: boolean }> = {}) {
  const { BranchPicker } = await import('./BranchPicker')
  const onCheckout = vi.fn()
  const onCreate = vi.fn()
  const onFetch = vi.fn(async () => !fetchFails)
  render(
    <BranchPicker
      branch={over.branch ?? 'main'}
      sync={{ ...sync, detached: over.detached ?? false, hasRemote: over.hasRemote ?? true }}
      busy={null}
      onCheckout={onCheckout}
      onCreate={onCreate}
      onFetch={onFetch}
    />,
  )
  return { onCheckout, onCreate, onFetch }
}

describe('BranchPicker', () => {
  it('fetches, then lists local and remote branches', async () => {
    const { onFetch } = await renderPicker()
    fireEvent.click(screen.getByRole('button', { name: /main/ }))
    await screen.findByRole('menuitem', { name: /develop/ })
    expect(onFetch).toHaveBeenCalled()
    const items = screen.getAllByRole('menuitem').map((el) => el.textContent)
    expect(items[0]).toContain('main')
    expect(items[1]).toContain('develop')
    expect(items[2]).toContain('origin/feature-login')
    expect(items[2]).toContain('remote')
  })

  it('switches to the picked branch and filters', async () => {
    const { onCheckout } = await renderPicker()
    fireEvent.click(screen.getByRole('button', { name: /main/ }))
    await screen.findByRole('menuitem', { name: /develop/ })
    fireEvent.change(screen.getByPlaceholderText('Filter branches'), { target: { value: 'login' } })
    expect(screen.queryByRole('menuitem', { name: /develop/ })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /origin\/feature-login/ }))
    expect(onCheckout).toHaveBeenCalledWith('origin/feature-login')
  })

  it('creates a branch from the New branch field', async () => {
    const { onCreate } = await renderPicker()
    fireEvent.click(screen.getByRole('button', { name: /main/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New branch…' }))
    const input = screen.getByPlaceholderText('Branch name')
    fireEvent.change(input, { target: { value: 'feat/x' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onCreate).toHaveBeenCalledWith('feat/x')
  })

  it('still lists branches when the fetch fails', async () => {
    fetchFails = true
    await renderPicker()
    fireEvent.click(screen.getByRole('button', { name: /main/ }))
    await screen.findByRole('menuitem', { name: /develop/ })
    expect(screen.getByText('Could not reach origin; showing what is known locally')).toBeTruthy()
  })

  it('does not fetch without a remote and shows a detached HEAD', async () => {
    const { onFetch } = await renderPicker({ branch: 'abc1234', detached: true, hasRemote: false })
    expect(screen.getByRole('button', { name: /Detached at abc1234/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Detached at abc1234/ }))
    await screen.findByRole('menuitem', { name: /develop/ })
    expect(onFetch).not.toHaveBeenCalled()
  })

  it('closes on Escape', async () => {
    await renderPicker()
    fireEvent.click(screen.getByRole('button', { name: /main/ }))
    const menu = await screen.findByRole('menu')
    act(() => void fireEvent.keyDown(menu, { key: 'Escape' }))
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  })
})

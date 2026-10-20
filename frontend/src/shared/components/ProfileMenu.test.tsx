import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { freshClient } from '../../test/boot'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

describe('ProfileMenu', () => {
  it('shows the account, opens settings, closes on Escape and signs out', async () => {
    await freshClient()
    const { TestSession, testSessionApi } = await import('../../test/testSession')
    const { ProfileMenu } = await import('./ProfileMenu')
    const api = testSessionApi()!
    const settings = vi.fn()
    render(<TestSession api={api}><ProfileMenu selected onSettings={settings} /></TestSession>)
    const account = screen.getByRole('button', { name: 'Account' })
    expect(account.getAttribute('aria-current')).toBe('page')
    fireEvent.click(account)
    expect(screen.getByRole('menu')).toBeTruthy()
    for (const item of screen.getAllByRole('menuitem')) expect(item.classList.contains('menu-item')).toBe(true)
    expect(screen.getByText(api.session.user.name)).toBeTruthy()
    expect(screen.getByText(api.session.user.email)).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(account)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Settings' }))
    expect(settings).toHaveBeenCalledOnce()
    fireEvent.click(account)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }))
    await waitFor(() => expect(api.signOut).toHaveBeenCalledOnce())
  })
})

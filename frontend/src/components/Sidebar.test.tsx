import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

describe('Sidebar terminal button (6a)', () => {
  it('toggles the terminal panel', async () => {
    const sidebar = async () => {
      const { Sidebar } = await import('./Sidebar')
      return <Sidebar />
    }
    await bootWorkspace({}, sidebar)
    const { terminal } = await import('../store/terminal')
    expect(terminal.getState().mode).toBe('collapsed')
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }))
    expect(terminal.getState().mode).toBe('open')
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }))
    expect(terminal.getState().mode).toBe('collapsed')
  })
})

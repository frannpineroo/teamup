import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../test/boot'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

describe('Sidebar terminal button', () => {
  it('shows Desk', async () => {
    const sidebar = async () => {
      const { Sidebar } = await import('./Sidebar')
      return <Sidebar />
    }
    const booted = await bootWorkspace({}, sidebar)
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }))
    expect(booted.store.view).toBe('overview')
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }))
    expect(booted.store.view).toBe('terminal')
  })
})

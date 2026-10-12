import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { session } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

async function switcher() {
  const { ProjectSwitcher } = await import('./ProjectSwitcher')
  return <ProjectSwitcher />
}

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: /Workspace/ }))

describe('ProjectSwitcher', () => {
  it('lists the other projects and switches', async () => {
    const base = session()
    const withDocs = {
      ...base,
      workspaces: [...base.workspaces, { ...base.workspaces[0], id: 'ws-2', name: 'Docs', repoUrl: 'https://github.com/a/docs' }],
    }
    const { sessionApi } = await bootWorkspace({}, switcher, { session: withDocs })
    openMenu()
    const menu = screen.getByRole('menu')
    expect(within(menu).queryByRole('menuitem', { name: 'Workspace' })).toBeNull()
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Docs' }))
    expect(sessionApi.openProject).toHaveBeenCalledWith('ws-2')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens settings and goes home', async () => {
    const booted = await bootWorkspace({}, switcher)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Settings' }))
    await waitFor(() => expect(booted.store.view).toBe('settings'))
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Back to Home' }))
    expect(booted.sessionApi.goHome).toHaveBeenCalled()
  })

  it('creates a project and opens it', async () => {
    const { sessionApi } = await bootWorkspace({}, switcher)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'New project…' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Shop' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(sessionApi.openProject).toHaveBeenCalledWith('ws-new-1'))
    expect(sessionApi.refresh).toHaveBeenCalled()
  })
})

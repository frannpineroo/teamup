import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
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

it('shows both dots and the closed button only for agents in other projects', async () => {
  const base = session()
  const { client } = await bootWorkspace({}, switcher, { session: { ...base, workspaces: [...base.workspaces, { ...base.workspaces[0], id: 'P1', name: 'delfin' }] } })
  const { terminal } = await import('../../store/terminal')
  act(() => {
    terminal.addTab({ id: 'other', cli: 'claude', title: 'Claude Code', active: true }, 'P1')
    terminal.markWaiting('other')
  })
  expect(screen.getByRole('button', { name: 'Workspace, agent waiting in another project' }).querySelector('.tab-waiting')).toBeTruthy()
  openMenu()
  expect(screen.getByRole('menuitem', { name: 'delfin, agent waiting' }).querySelector('.tab-waiting')).toBeTruthy()
  expect(client.terminal.close).not.toHaveBeenCalled()
})

it('shows both dots in order and keeps the closed button clear for the current project', async () => {
  const base = session()
  const { client } = await bootWorkspace({}, switcher, { session: { ...base, workspaces: [...base.workspaces, { ...base.workspaces[0], id: 'P1', name: 'delfin' }] } })
  const { terminal } = await import('../../store/terminal')
  act(() => {
    terminal.addTab({ id: 'current', cli: 'claude', title: 'Claude Code', active: true }, terminal.getState().project)
    terminal.markWaiting('current')
  })
  expect(screen.getByRole('button', { name: 'Workspace' }).querySelector('.tab-waiting')).toBeNull()
  const { assignments } = await import('../../store/assignments')
  client.assignments.stored = [{ workspaceId: 'P1', workspaceName: 'delfin', taskId: 'task-new', taskTitle: 'Task', actorId: 'u', actorName: 'Ana', opSeq: 1, at: '2026-11-08T12:00:00Z' }]
  await act(() => assignments.load())
  act(() => { terminal.addTab({ id: 'other', cli: 'claude', title: 'Claude Code', active: true }, 'P1'); terminal.markWaiting('other') })
  openMenu()
  const row = screen.getByRole('menuitem', { name: 'delfin, agent waiting, new tasks for you' })
  expect([...row.querySelectorAll('i')].map((i) => i.className)).toEqual(['tab-waiting', 'new-dot'])
})

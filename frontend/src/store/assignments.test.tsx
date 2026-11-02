import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Assignment } from '../client/types'
import { bootWorkspace, freshClient } from '../test/boot'
import { serverOp, session, task } from '../test/builders'
import type { FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const assigned = (overrides: Partial<Assignment> = {}): Assignment => ({
  workspaceId: 'ws-2',
  workspaceName: 'Oikos',
  taskId: 'task-1',
  taskTitle: '',
  actorId: 'user-2',
  actorName: 'Ana',
  opSeq: 7,
  at: '2026-11-02T12:00:00Z',
  ...overrides,
})

let hasFocus: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  localStorage.clear()
})
afterEach(() => {
  hasFocus.mockRestore()
})

describe('assignment store', () => {
  let client: FakeClient
  let stop: () => void

  async function stores() {
    const { assignments, unseenInWorkspace, workspacesWithUnseen } = await import('./assignments')
    const { alerts, openTarget } = await import('./alerts')
    return { assignments, unseenInWorkspace, workspacesWithUnseen, alerts, openTarget }
  }

  beforeEach(async () => {
    client = await freshClient()
    stop = (await import('./assignments')).assignments.start()
  })
  afterEach(() => stop())

  it('a new assignment in the open project raises an alert with its number and marks the task', async () => {
    const { assignments, alerts, unseenInWorkspace, workspacesWithUnseen } = await stores()
    assignments.setPlace({ workspaceId: 'ws-2', taskId: null, task: () => ({ seq: 42, title: 'Login' }) })
    client.assignments.emitNew(assigned())
    expect(alerts.getState()).toHaveLength(1)
    expect(alerts.getState()[0]).toMatchObject({
      key: 'task:ws-2:task-1',
      title: 'Ana assigned you #42',
      body: 'Login · Oikos',
      target: { kind: 'task', workspaceId: 'ws-2', taskId: 'task-1' },
    })
    expect(unseenInWorkspace('ws-2')).toEqual(new Set(['task-1']))
    expect(workspacesWithUnseen()).toEqual(new Set(['ws-2']))
    expect(client.notifications.notify).toHaveBeenCalledWith('Ana assigned you #42', 'Login · Oikos', {
      kind: 'task',
      workspaceId: 'ws-2',
      taskId: 'task-1',
    })
  })

  it('another project uses the title from the op, or just the project', async () => {
    const { alerts } = await stores()
    client.assignments.emitNew(assigned({ taskTitle: 'Login' }))
    expect(alerts.getState()[0]).toMatchObject({ title: 'Ana assigned you a task', body: 'Login · Oikos' })
    client.assignments.emitNew(assigned({ taskId: 'task-2' }))
    expect(alerts.getState()[1]).toMatchObject({ title: 'Ana assigned you a task', body: 'Oikos' })
  })

  it('an unknown actor reads as Someone', async () => {
    const { alerts } = await stores()
    client.assignments.emitNew(assigned({ actorName: '' }))
    expect(alerts.getState()[0].title).toBe('Someone assigned you a task')
  })

  it('looking at the task: no alert, and it is seen', async () => {
    const { assignments, alerts, unseenInWorkspace } = await stores()
    hasFocus.mockReturnValue(true)
    assignments.setPlace({ workspaceId: 'ws-2', taskId: 'task-1', task: () => undefined })
    client.assignments.emitNew(assigned())
    expect(alerts.getState()).toEqual([])
    expect(unseenInWorkspace('ws-2').size).toBe(0)
    expect(client.assignments.see).toHaveBeenCalledWith('ws-2', 'task-1')
  })

  it('the task open behind another app alerts, and coming back sees it', async () => {
    const { assignments, alerts, unseenInWorkspace } = await stores()
    assignments.setPlace({ workspaceId: 'ws-2', taskId: 'task-1', task: () => undefined })
    client.assignments.emitNew(assigned())
    expect(alerts.getState()).toHaveLength(1)
    hasFocus.mockReturnValue(true)
    window.dispatchEvent(new Event('focus'))
    expect(alerts.getState()).toEqual([])
    expect(unseenInWorkspace('ws-2').size).toBe(0)
  })

  it('startup loads the marks without alerts or notifications', async () => {
    const { assignments, alerts, unseenInWorkspace } = await stores()
    client.assignments.stored = [assigned()]
    await assignments.load()
    expect(unseenInWorkspace('ws-2')).toEqual(new Set(['task-1']))
    expect(alerts.getState()).toEqual([])
    expect(client.notifications.notify).not.toHaveBeenCalled()
  })

  it('asks for the first check only after loading and listening', async () => {
    const { assignments } = await stores()
    stop()
    client.assignments.check.mockClear()
    let finish = (_list: Assignment[]) => {}
    client.assignments.unseen.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    stop = assignments.start()
    expect(client.assignments.check).not.toHaveBeenCalled()
    finish([])
    await waitFor(() => expect(client.assignments.check).toHaveBeenCalledTimes(1))
  })

  it('a task seen while loading does not get its mark back', async () => {
    const { assignments, unseenInWorkspace } = await stores()
    client.assignments.emitNew(assigned())
    let finish = (_list: Assignment[]) => {}
    client.assignments.unseen.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const loading = assignments.load()
    assignments.see('ws-2', 'task-1')
    finish([assigned()])
    await loading
    expect(unseenInWorkspace('ws-2').size).toBe(0)
  })

  it('an assignment arriving while loading keeps its mark and alert', async () => {
    const { assignments, alerts, unseenInWorkspace } = await stores()
    let finish = (_list: Assignment[]) => {}
    client.assignments.unseen.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const loading = assignments.load()
    client.assignments.emitNew(assigned())
    finish([])
    await loading
    expect(unseenInWorkspace('ws-2')).toEqual(new Set(['task-1']))
    expect(alerts.getState()).toHaveLength(1)
  })

  it('stopping forgets the account: another one starts clean', async () => {
    const { alerts, unseenInWorkspace } = await stores()
    client.assignments.emitNew(assigned())
    stop()
    expect(unseenInWorkspace('ws-2').size).toBe(0)
    expect(alerts.getState()).toEqual([])
    stop = () => {}
  })

  it('twenty at once: three alerts, twenty marks', async () => {
    const { alerts, unseenInWorkspace } = await stores()
    for (let i = 0; i < 20; i++) client.assignments.emitNew(assigned({ taskId: `task-${i}` }))
    expect(alerts.getState().map((a) => a.key)).toEqual(['task:ws-2:task-17', 'task:ws-2:task-18', 'task:ws-2:task-19'])
    expect(unseenInWorkspace('ws-2').size).toBe(20)
  })

  it('opening the task clears its mark and alert', async () => {
    const { assignments, alerts, unseenInWorkspace } = await stores()
    client.assignments.emitNew(assigned())
    assignments.see('ws-2', 'task-1')
    expect(unseenInWorkspace('ws-2').size).toBe(0)
    expect(alerts.getState()).toEqual([])
    expect(client.assignments.see).toHaveBeenCalledTimes(1)
    assignments.see('ws-2', 'task-1')
    expect(client.assignments.see).toHaveBeenCalledTimes(1)
  })

  it('a click opens the other project and leaves the task pending for it', async () => {
    const { alerts, openTarget } = await stores()
    const openProject = vi.fn()
    alerts.setOpenProject(openProject)
    openTarget({ kind: 'task', workspaceId: 'ws-2', taskId: 'task-1' })
    expect(openProject).toHaveBeenCalledWith('ws-2')
    expect(alerts.getPendingOpen()).toEqual({ workspaceId: 'ws-2', taskId: 'task-1' })
  })
})

describe('assignments while a project boots', () => {
  it('an assignment during the boot screen still alerts once the project is up', async () => {
    const client = await freshClient()
    client.sessionValue = session()
    vi.spyOn(client, 'snapshot').mockImplementation(() => new Promise(() => {}))
    const { Root } = await import('../Root')
    const { TestSession } = await import('../test/testSession')
    const { alerts } = await import('./alerts')
    render(
      <TestSession>
        <Root />
      </TestSession>,
    )
    await screen.findByRole('status')
    await waitFor(() => expect(client.assignments.check).toHaveBeenCalled())
    act(() => client.assignments.emitNew(assigned()))
    expect(alerts.getState()).toHaveLength(1)
  })
})

describe('assignments in an open project', () => {
  it('opens the pending task once the project is up', async () => {
    const client = await freshClient()
    const { assignments } = await import('./assignments')
    const { alerts, openTarget } = await import('./alerts')
    const stop = assignments.start()
    alerts.setOpenProject(() => {})
    openTarget({ kind: 'task', workspaceId: 'ws-1', taskId: 'task-1' })
    const booted = await bootWorkspace({ tasks: [task('task-1')] }, undefined, { client })
    await waitFor(() => expect(booted.store.recentTaskIds).toEqual(['task-1']))
    expect(alerts.getPendingOpen()).toBeNull()
    stop()
  })

  it('a task from another project stays pending', async () => {
    const client = await freshClient()
    const { alerts, openTarget } = await import('./alerts')
    alerts.setOpenProject(() => {})
    openTarget({ kind: 'task', workspaceId: 'ws-9', taskId: 'task-1' })
    const { store } = await bootWorkspace({ tasks: [task('task-1')] }, undefined, { client })
    expect(store.recentTaskIds).toEqual([])
    expect(alerts.getPendingOpen()).not.toBeNull()
  })

  it('uses the number and title of a task in the open project', async () => {
    const client = await freshClient()
    const { assignments } = await import('./assignments')
    const { alerts } = await import('./alerts')
    const stop = assignments.start()
    await bootWorkspace({ tasks: [task('task-1', { seq: 42, title: 'Login' })] }, undefined, { client })
    act(() => client.assignments.emitNew(assigned({ workspaceId: 'ws-1', workspaceName: 'Workspace' })))
    expect(alerts.getState()[0]).toMatchObject({ title: 'Ana assigned you #42', body: 'Login · Workspace' })
    stop()
  })

  it('a live op assigning me asks for a check at once; others do not', async () => {
    const { client } = await bootWorkspace({ tasks: [task('task-1')] })
    act(() => client.echo([serverOp('task.assign', 'task-1', { actorId: 'user-3', actorKind: 'user' }, 1, 'user-2')]))
    expect(client.assignments.check).not.toHaveBeenCalled()
    act(() => client.echo([serverOp('task.assign', 'task-1', { actorId: 'user-1', actorKind: 'user' }, 2, 'user-1')]))
    expect(client.assignments.check).not.toHaveBeenCalled()
    act(() => client.echo([serverOp('task.assign', 'task-1', { actorId: 'user-1', actorKind: 'user' }, 3, 'user-2')]))
    expect(client.assignments.check).toHaveBeenCalledTimes(1)
    act(() => client.echo([serverOp('task.create', 'task-2', { title: 'New', assigneeIds: ['user-1'] }, 4, 'user-2')]))
    expect(client.assignments.check).toHaveBeenCalledTimes(2)
  })
})

describe('marks', () => {
  async function boot(child: () => Promise<React.ReactNode>) {
    const client = await freshClient()
    client.assignments.stored = [assigned({ workspaceId: 'ws-1' }), assigned({ workspaceId: 'ws-2', taskId: 'task-9' })]
    const { assignments } = await import('./assignments')
    await assignments.load()
    const s = session()
    s.workspaces.push({ ...s.workspaces[0], id: 'ws-2', name: 'Oikos' })
    return bootWorkspace({ tasks: [task('task-1', { seq: 1, title: 'Login' }), task('task-2', { seq: 2, title: 'Other' })] }, child, { client, session: s })
  }

  it('on the task card', async () => {
    await boot(async () => {
      const { TaskCard } = await import('../shared/components/TaskCard')
      return (
        <>
          <TaskCard task={{ ...task('task-1', { seq: 1, title: 'Login' }), labelIds: [], participantIds: [], checklist: [] } as never} onDragStart={() => {}} onDragEnd={() => {}} />
          <TaskCard task={{ ...task('task-2', { seq: 2, title: 'Other' }), labelIds: [], participantIds: [], checklist: [] } as never} onDragStart={() => {}} onDragEnd={() => {}} />
        </>
      )
    })
    expect(await screen.findByRole('button', { name: '#1 Login, new for you' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '#2 Other' })).toBeTruthy()
    expect(document.querySelectorAll('.new-dot')).toHaveLength(1)
  })

  it('on the Tasks icon of the rail, only for the open project', async () => {
    await boot(async () => {
      const { Rail } = await import('../shared/components/Rail')
      return <Rail onToggleSidebar={() => {}} />
    })
    expect(await screen.findByRole('button', { name: 'Tasks, assigned to you' })).toBeTruthy()
  })

  it('in the project switcher', async () => {
    await boot(async () => {
      const { ProjectSwitcher } = await import('../shared/components/ProjectSwitcher')
      return <ProjectSwitcher />
    })
    fireEvent.click(await screen.findByRole('button', { name: /Workspace/ }))
    expect(screen.getByRole('menuitem', { name: 'Oikos, new tasks for you' })).toBeTruthy()
  })
})

describe('Start', () => {
  it('marks a project in Recent', async () => {
    const client = await freshClient()
    const s = session()
    s.workspaces.push({ ...s.workspaces[0], id: 'ws-2', name: 'Oikos' })
    client.sessionValue = s
    client.assignments.stored = [assigned()]
    const { assignments } = await import('./assignments')
    await assignments.load()
    const { Start } = await import('../shared/components/Start')
    const { TestSession } = await import('../test/testSession')
    render(
      <TestSession>
        <Start />
      </TestSession>,
    )
    expect(await screen.findByRole('button', { name: /^Oikos.*, new tasks for you$/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Workspace/ }).getAttribute('aria-label')).toBeNull()
  })
})

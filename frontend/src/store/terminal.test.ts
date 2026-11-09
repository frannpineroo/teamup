import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

let client: FakeClient
let mod: typeof import('./terminal')

beforeEach(async () => {
  client = installFakeClient()
  localStorage.clear()
  mod = await import('./terminal')
  mod.resetTerminalStore()
})

afterEach(() => vi.restoreAllMocks())

describe('terminal store', () => {
  it('starts with no tabs', () => {
    expect(mod.terminal.getState()).toEqual({ project: '', views: {}, agentStates: {}, tabs: [], layouts: [], known: [], selected: '', activeBy: {}, activeId: null, reveal: 0, newTab: 0, error: null, waiting: [], deskVisible: false })
  })

  it('opens a tab, makes it active and reveals it', async () => {
    const before = mod.terminal.getState().reveal
    await mod.terminal.openTab('claude', 100, 30)
    expect(client.terminal.open).toHaveBeenCalledWith('', 'claude', 100, 30, undefined)
    const s = mod.terminal.getState()
    expect(s.tabs[0]).toMatchObject({ cli: 'claude', title: 'Claude Code' })
    expect(s.activeId).toBe(s.tabs[0].id)
    expect(s.reveal).toBe(before + 1)
  })

  it('names a task tab after the task', async () => {
    await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }, 'Fix login')
    expect(mod.terminal.getState().tabs.at(-1)).toMatchObject({ taskId: 'task-12', name: 'Fix login' })
  })

  it('renames, ignoring blank names', async () => {
    await mod.terminal.openTab('')
    const id = mod.terminal.getState().tabs[0].id
    mod.terminal.rename(id, '  api server ')
    expect(mod.terminal.getState().tabs[0].name).toBe('api server')
    mod.terminal.rename(id, '   ')
    expect(mod.terminal.getState().tabs[0].name).toBe('api server')
  })

  it('drops a tab whose program exited and activates the previous one', async () => {
    await mod.terminal.openTab('')
    await mod.terminal.openTab('claude')
    const [first, second] = mod.terminal.getState().tabs
    mod.terminal.exited(second.id)
    expect(mod.terminal.getState().tabs.map((t) => t.id)).toEqual([first.id])
    expect(mod.terminal.getState().activeId).toBe(first.id)
    mod.terminal.exited(first.id)
    expect(mod.terminal.getState()).toMatchObject({ tabs: [], activeId: null })
  })

  it('closing a tab that is not active keeps the active one', async () => {
    await mod.terminal.openTab('')
    await mod.terminal.openTab('')
    const [first, second] = mod.terminal.getState().tabs
    await mod.terminal.closeSession(first.id)
    expect(mod.terminal.getState().activeId).toBe(second.id)
    expect(client.terminal.close).toHaveBeenCalledWith(first.id)
  })

  it('reveals the error when opening fails, and retry keeps the task and name', async () => {
    client.terminal.open.mockRejectedValueOnce(new Error('nope'))
    const reveal = mod.terminal.getState().reveal
    await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12 }, 'Fix login')
    expect(mod.terminal.getState().error).toMatchObject({ message: 'nope', name: 'Fix login' })
    expect(mod.terminal.getState().reveal).toBe(reveal + 1)
    await mod.terminal.retry()
    expect(client.terminal.open).toHaveBeenLastCalledWith('', 'claude', 80, 24, { id: 'task-12', seq: 12 })
    expect(mod.terminal.getState().tabs.at(-1)?.name).toBe('Fix login')
  })

  it('liveTabCount counts every open tab', async () => {
    await mod.terminal.openTab('')
    await mod.terminal.openTab('')
    expect(mod.liveTabCount(mod.terminal.getState())).toBe(2)
  })
})

describe('leaving a project', () => {
  it('closeAll closes every tab', async () => {
    await mod.terminal.openTab('')
    await mod.terminal.openTab('')
    await mod.terminal.closeAll()
    expect(mod.terminal.getState().tabs).toEqual([])
    expect(mod.terminal.getState().activeId).toBeNull()
    expect(client.terminal.close).toHaveBeenCalledTimes(2)
  })

  it("activeWorktree is the selected worktree, '' for Other terminals and Home", async () => {
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('')
    mod.terminal.setWorktrees([{ path: '/w/a', main: true }, { path: '/w/b', main: false }])
    mod.terminal.selectWorktree('/w/b')
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('/w/b')
    await mod.terminal.openTab('', 80, 24, undefined, undefined, '/gone')
    expect(mod.terminal.getState().selected).toBe(mod.OTHER_TERMINALS)
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('')
  })
})

const list = [{ path: '/w/a', main: true }, { path: '/w/b', main: false }]
const open = (path: string) => mod.terminal.openTab('', 80, 24, undefined, undefined, path)

describe('worktree groups', () => {
  it('each worktree keeps its own tabs and active tab', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/a')
    await open('/w/b')
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/a').map((l) => l.id)).toEqual(['tab-term-1', 'tab-term-2'])
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/b').map((l) => l.id)).toEqual(['tab-term-3'])
    mod.terminal.selectWorktree('/w/a')
    expect(mod.terminal.getState().activeId).toBe('term-2')
    expect(mod.visiblePanes(mod.terminal.getState())).toEqual(['term-2'])
    mod.terminal.selectTab('tab-term-1')
    expect(mod.terminal.getState().activeId).toBe('term-1')
    mod.terminal.selectTab('tab-term-3')
    expect(mod.terminal.getState().selected).toBe('/w/a')
    expect(mod.terminal.getState().activeId).toBe('term-1')
  })

  it('opening in another worktree switches to it', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    expect(mod.terminal.getState().selected).toBe('/w/b')
    expect(mod.activeLayout(mod.terminal.getState())?.worktree).toBe('/w/b')
  })

  it('closing the last tab of a background worktree keeps the selection', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    const reveal = mod.terminal.getState().reveal
    mod.terminal.exited('term-1')
    expect(mod.terminal.getState()).toMatchObject({ selected: '/w/b', activeId: 'term-2', reveal })
    expect(mod.terminal.getState().activeBy['/w/a']).toBeUndefined()
  })

  it("a removed worktree's tabs go to Other terminals", async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    mod.terminal.setWorktrees([list[0]])
    expect(mod.groupOf(mod.terminal.getState(), '/w/b')).toBe(mod.OTHER_TERMINALS)
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/a').map((l) => l.id)).toEqual(['tab-term-1'])
    expect(mod.groupLayouts(mod.terminal.getState(), mod.OTHER_TERMINALS).map((l) => l.id)).toEqual(['tab-term-2'])
    expect(mod.terminal.getState().selected).toBe('/w/a')
    mod.terminal.select('term-2')
    mod.terminal.setWorktrees([list[0]])
    expect(mod.terminal.getState().selected).toBe(mod.OTHER_TERMINALS)
    await mod.terminal.closeLayout('tab-term-2')
    expect(mod.terminal.getState().tabs.map((t) => t.id)).toEqual(['term-1'])
    expect(mod.terminal.getState().selected).toBe('/w/a')
  })

  it('select(sessionId) jumps to its worktree', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    mod.terminal.select('term-1')
    expect(mod.terminal.getState()).toMatchObject({ selected: '/w/a', activeId: 'term-1' })
  })

  it('with no worktrees everything is one group', async () => {
    await open('/w/a')
    await open('/w/b')
    expect(mod.groupLayouts(mod.terminal.getState(), '')).toHaveLength(2)
    expect(mod.terminal.getState().selected).toBe('')
    expect(mod.activeWorktree(mod.terminal.getState())).toBe('')
  })

  it('waiting belongs only to its own group', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    mod.terminal.markWaiting('term-1')
    expect(mod.groupWaiting('/w/a')(mod.terminal.getState())).toBe(true)
    expect(mod.groupWaiting('/w/b')(mod.terminal.getState())).toBe(false)
  })

  it('closeAll clears tabs, layouts and the selection', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await mod.terminal.closeAll()
    expect(mod.terminal.getState()).toMatchObject({ tabs: [], layouts: [], activeBy: {}, selected: '', activeId: null })
  })

  it('revealDesk reveals the selected group without switching sessions', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    mod.terminal.selectWorktree('/w/b')
    const before = mod.terminal.getState().reveal
    mod.terminal.revealDesk()
    expect(mod.terminal.getState()).toMatchObject({ selected: '/w/b', activeId: null, reveal: before + 1 })
  })
})


it('a task tab is not named, a renamed one is', async () => {
  await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12, title: 'Fix login' }, 'Fix login')
  expect(mod.terminal.getState().tabs[0]).toMatchObject({ name: 'Fix login', named: false })
  mod.terminal.rename('term-1', 'My name')
  expect(mod.terminal.getState().tabs[0]).toMatchObject({ name: 'My name', named: true })
  await mod.terminal.openTab('claude', 80, 24, { id: 'task-12', seq: 12, title: 'Fix login' }, 'Custom')
  expect(mod.terminal.getState().tabs[1].named).toBe(true)
})

it('moveTab reorders within the worktree only', async () => {
  mod.terminal.setWorktrees(list)
  await open('/w/a')
  await open('/w/b')
  await open('/w/a')
  await open('/w/b')
  const before = mod.terminal.getState()
  mod.terminal.moveTab('tab-term-3', 0)
  const after = mod.terminal.getState()
  expect(after.layouts.map((l) => l.id)).toEqual(['tab-term-3', 'tab-term-2', 'tab-term-1', 'tab-term-4'])
  expect(mod.groupLayouts(after, '/w/b').map((l) => l.id)).toEqual(['tab-term-2', 'tab-term-4'])
  expect(after.tabs).toBe(before.tabs)
  expect(after.activeId).toBe(before.activeId)
})

describe('split panes', () => {
  it("split opens a shell in the active tab's worktree", async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await open('/w/b')
    mod.terminal.selectWorktree('/w/a')
    await mod.terminal.split('row', undefined, 100, 30)
    expect(client.terminal.open).toHaveBeenLastCalledWith('', '', 100, 30, undefined, '/w/a')
    expect(mod.visiblePanes(mod.terminal.getState())).toEqual(['term-1', 'term-3'])
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/b')[0].root).toEqual({ kind: 'pane', id: 'term-2' })
  })

  it('split with a target splits that pane, not the focused one', async () => {
    await open('/w/a')
    await mod.terminal.split('row')
    await mod.terminal.split('column', 'term-1')
    expect(mod.activeLayout(mod.terminal.getState())?.root).toMatchObject({
      kind: 'split', dir: 'row', a: { kind: 'split', dir: 'column', a: { id: 'term-1' }, b: { id: 'term-3' } }, b: { id: 'term-2' },
    })
    expect(mod.terminal.getState().activeId).toBe('term-3')
  })

  it('split with no tab opens a shell tab in the selected worktree', async () => {
    mod.terminal.setWorktrees(list)
    mod.terminal.selectWorktree('/w/b')
    await mod.terminal.split('row')
    expect(client.terminal.open).toHaveBeenLastCalledWith('', '', 80, 24, undefined, '/w/b')
    expect(mod.visiblePanes(mod.terminal.getState())).toEqual(['term-1'])
  })

  it('closing the last pane closes the tab', async () => {
    await open('/w/a')
    await mod.terminal.split('row')
    await mod.terminal.closeSession('term-2')
    expect(mod.visiblePanes(mod.terminal.getState())).toEqual(['term-1'])
    expect(mod.terminal.getState().activeId).toBe('term-1')
    await mod.terminal.closeSession('term-1')
    expect(mod.terminal.getState()).toMatchObject({ tabs: [], layouts: [], activeId: null })
  })

  it('a pane that exits in the background leaves its sibling', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/a')
    await mod.terminal.split('row')
    await open('/w/b')
    const reveal = mod.terminal.getState().reveal
    mod.terminal.exited('term-1')
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/a')[0]).toMatchObject({ root: { kind: 'pane', id: 'term-2' }, focus: 'term-2' })
    expect(mod.terminal.getState()).toMatchObject({ selected: '/w/b', activeId: 'term-3', reveal })
    mod.terminal.exited('term-2')
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/a')).toEqual([])
    expect(mod.terminal.getState()).toMatchObject({ selected: '/w/b', activeId: 'term-3', reveal })
  })

  it('a split tab is one tab in the bar and focusPane stays within the selected tab', async () => {
    mod.terminal.setWorktrees(list)
    await open('/w/b')
    await open('/w/a')
    await mod.terminal.split('row')
    mod.terminal.focusPane('term-2')
    expect(mod.terminal.getState().activeId).toBe('term-2')
    mod.terminal.focusPane('term-1')
    await mod.terminal.split('row', 'term-1')
    expect(mod.terminal.getState().tabs).toHaveLength(3)
    expect(mod.terminal.getState().activeId).toBe('term-2')
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/a')).toHaveLength(1)
    expect(mod.groupLayouts(mod.terminal.getState(), '/w/b')[0].root).toEqual({ kind: 'pane', id: 'term-1' })
  })

  it('split errors reveal a retryable shell error without losing existing panes', async () => {
    await open('/w/a')
    client.terminal.open.mockRejectedValueOnce(new Error('no shell'))
    await mod.terminal.split('row')
    expect(mod.terminal.getState().error).toMatchObject({ message: 'no shell', cli: '', worktree: '/w/a' })
    expect(mod.visiblePanes(mod.terminal.getState())).toEqual(['term-1'])
  })
})

it('group navigation and closing never touch interleaved tabs from another worktree', async () => {
  const t = mod.terminal
  t.setWorktrees([{ path: '/a', main: true }, { path: '/b', main: false }])
  for (const path of ['/a', '/b', '/a']) await t.openTab('', 80, 24, undefined, undefined, path)
  t.goToTab(1); expect(t.getState().activeId).toBe('term-1')
  t.goToTab(3); expect(t.getState().activeId).toBe('term-1')
  t.stepTab(-1); expect(t.getState().activeId).toBe('term-3')
  await t.closeGroup('/a')
  expect(t.getState().tabs.map(tab => tab.id)).toEqual(['term-2'])
  const reveal = t.getState().reveal
  t.requestNewTab()
  expect(t.getState()).toMatchObject({ newTab: 1, reveal: reveal + 1 })
})

describe('project views', () => {
  const t = () => mod.terminal
  it('each project keeps its own view and switching closes nothing', async () => {
    t().setProject('P1')
    t().setWorktrees(list, 'P1')
    await open('/w/a'); await open('/w/a')
    t().selectWorktree('/w/b')
    const before = t().getState()
    t().setProject('P2')
    expect(t().getState()).toMatchObject({ layouts: [], selected: '', activeId: null })
    t().setProject('P1')
    expect(t().getState()).toMatchObject({ layouts: before.layouts, selected: '/w/b', activeBy: before.activeBy })
    expect(client.terminal.close).not.toHaveBeenCalled()
    expect(client.projects.close).not.toHaveBeenCalled()
  })

  it('a session exits in a background project without changing the current view', async () => {
    t().setProject('P1'); await open('/w/a')
    t().setAgentState('term-1', 'working')
    t().setProject('P2'); await open('/w/b')
    const before = t().getState()
    t().exited('term-1')
    expect(t().getState().layouts).toBe(before.layouts)
    expect(t().getState().activeBy).toBe(before.activeBy)
    expect(t().getState().selected).toBe(before.selected)
    expect(t().getState().views.P1.layouts).toEqual([])
    expect(mod.agentState(t().getState(), 'term-1')).toBeNull()
  })

  it('waiting belongs to its project and clears when that project is viewed', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    t().setProject('P1'); t().setWorktrees(list, 'P1'); await open('/w/a')
    t().setProject('P2'); t().setWorktrees(list, 'P2'); await open('/w/a')
    t().setDeskVisible(true)
    t().markWaiting('term-1')
    expect(mod.projectWaiting('P1')(t().getState())).toBe(true)
    expect(mod.othersWaiting(t().getState())).toBe(true)
    expect(mod.groupWaiting('/w/a')(t().getState())).toBe(false)
    t().setProject('P1')
    expect(t().getState().waiting).toEqual([])
  })

  it("select of another project's session edits that view only", async () => {
    t().setProject('P1'); t().setWorktrees(list, 'P1'); await open('/w/b')
    t().selectWorktree('/w/a')
    t().setProject('P2')
    const before = t().getState()
    t().select('term-1')
    expect(t().getState()).toMatchObject({ project: 'P2', selected: before.selected, layouts: before.layouts })
    expect(t().getState().views.P1.selected).toBe('/w/b')
  })

  it('addTab opens into a project that has no view yet', () => {
    t().addTab({ id: 'resumed', cli: 'claude', title: 'Claude Code', active: true, worktree: '/w/a' }, 'P1', { session: 'abc-123' })
    expect(t().getState().layouts).toEqual([])
    expect(t().getState().tabs[0]).toMatchObject({ project: 'P1', session: 'abc-123', openedAt: expect.any(Number) })
    t().setProject('P1')
    expect(t().getState().activeId).toBe('resumed')
  })

  it.each(['open', 'split'] as const)('a pending %s stays in its project after switching', async (kind) => {
    t().setProject('P1'); t().setWorktrees(list, 'P1')
    if (kind === 'split') await open('/w/a')
    let resolve!: (info: import('../client/types').TerminalInfo) => void
    client.terminal.open.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    const pending = kind === 'split' ? t().split('row') : open('/w/a')
    t().setProject('P2')
    resolve({ id: 'late', cli: '', title: 'Shell', active: true, worktree: '/w/a' })
    await pending
    expect(t().getState().tabs.find((tab) => tab.id === 'late')?.project).toBe('P1')
    expect(t().getState().layouts).toEqual([])
    t().setProject('P1')
    expect(mod.visiblePanes(t().getState())).toContain('late')
  })

  it('closeProject closes only that project and removes its view and agent state', async () => {
    t().setProject('P1'); await open('/w/a'); t().setAgentState('term-1', 'waiting')
    t().setProject('P2'); await open('/w/b')
    await t().closeProject('P1')
    expect(client.terminal.close.mock.calls).toEqual([['term-1']])
    expect(t().getState().views.P1).toBeUndefined()
    expect(t().getState().activeId).toBe('term-2')
    expect(mod.projectTabCount(t().getState(), 'P1')).toBe(0)
    expect(mod.liveTabCount(t().getState())).toBe(1)
    expect(t().getState().agentStates).toEqual({})
  })

  it('agentState starts empty and can be cleared or removed on exit', async () => {
    await open('/w/a')
    expect(mod.agentState(t().getState(), 'term-1')).toBeNull()
    t().setAgentState('term-1', 'working')
    expect(mod.agentState(t().getState(), 'term-1')).toBe('working')
    t().setAgentState('term-1', '')
    expect(mod.agentState(t().getState(), 'term-1')).toBeNull()
    t().setAgentState('term-1', 'waiting'); t().exited('term-1')
    expect(t().getState().agentStates).toEqual({})
  })

  it('setWorktrees after switching back keeps the selection', () => {
    t().setProject('P1'); t().setWorktrees(list, 'P1'); t().selectWorktree('/w/b')
    t().setProject('P2'); t().setProject('P1'); t().setWorktrees(list, 'P1')
    expect(t().getState().selected).toBe('/w/b')
  })

  it('closeAll clears every view and agent state', async () => {
    t().setProject('P1'); await open('/w/a'); t().setAgentState('term-1', 'working')
    t().setProject('P2'); await open('/w/b')
    await t().closeAll()
    expect(t().getState()).toMatchObject({ views: {}, agentStates: {}, tabs: [], layouts: [] })
    expect(client.terminal.close).toHaveBeenCalledTimes(2)
  })
})

it('a Home tab opens with no workspace and a project tab uses its workspace', async () => {
  await mod.terminal.openTab('claude')
  expect(client.terminal.open).toHaveBeenLastCalledWith('', 'claude', 80, 24, undefined)
  mod.terminal.setProject('P1')
  await mod.terminal.openTab('claude')
  expect(client.terminal.open).toHaveBeenLastCalledWith('P1', 'claude', 80, 24, undefined)
})

it('a resumed tab in a new project remains selected when its worktrees first load', () => {
  mod.terminal.addTab({ id: 'resumed', cli: 'claude', title: 'Claude Code', active: true, worktree: '/w/b' }, 'P1', { session: 'abc' })
  mod.terminal.setProject('P1')
  mod.terminal.setWorktrees(list, 'P1')
  expect(mod.terminal.getState()).toMatchObject({ selected: '/w/b', activeId: 'resumed' })
})

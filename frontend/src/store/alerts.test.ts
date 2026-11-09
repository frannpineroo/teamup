import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeClient, type FakeClient } from '../test/fakeClient'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

let client: FakeClient
let stop: () => void
let hasFocus: ReturnType<typeof vi.spyOn>

async function stores() {
  const { terminal } = await import('./terminal')
  const { alerts, openTarget } = await import('./alerts')
  return { terminal, alerts, openTarget }
}

/** Two tabs, term-1 and term-2, with term-1 active. */
async function twoTabs() {
  const s = await stores()
  await s.terminal.openTab('claude')
  await s.terminal.openTab('claude')
  s.terminal.select('term-1')
  return s
}

beforeEach(async () => {
  client = installFakeClient()
  hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  ;(await import('./terminal')).resetTerminalStore()
  const { alerts, resetAlertsStore } = await import('./alerts')
  resetAlertsStore()
  stop = alerts.start()
})

afterEach(() => {
  stop()
  hasFocus.mockRestore()
})

describe('an agent waiting', () => {
  it('on a hidden tab marks it and raises one alert', async () => {
    const { terminal, alerts } = await twoTabs()
    client.terminal.emitWaiting('term-2', 'Claude Code')
    expect(terminal.getState().waiting).toEqual(['term-2'])
    expect(alerts.getState()).toHaveLength(1)
    expect(alerts.getState()[0]).toMatchObject({ title: 'Claude Code is waiting', body: 'Claude Code' })
    expect(client.notifications.notify).toHaveBeenCalledTimes(1)
    expect(client.notifications.notify).toHaveBeenCalledWith('Claude Code is waiting', 'Claude Code', {
      kind: 'terminal',
      terminalId: 'term-2',
    })
  })

  it('names the project and falls back to Agent', async () => {
    const { alerts, terminal } = await twoTabs()
    alerts.setProjectName(() => 'Oikos')
    terminal.rename('term-2', 'login')
    client.terminal.emitWaiting('term-2', '')
    expect(alerts.getState()[0]).toMatchObject({ title: 'Agent is waiting', body: 'Oikos · login' })
  })

  it('does nothing while you look at that tab', async () => {
    const { terminal, alerts } = await twoTabs()
    hasFocus.mockReturnValue(true)
    terminal.setDeskVisible(true)
    client.terminal.emitWaiting('term-1', 'Claude Code')
    expect(terminal.getState().waiting).toEqual([])
    expect(alerts.getState()).toEqual([])
    expect(client.notifications.notify).not.toHaveBeenCalled()
  })

  it('in the focused app but elsewhere: alert without macOS', async () => {
    const { terminal, alerts } = await twoTabs()
    hasFocus.mockReturnValue(true)
    terminal.setDeskVisible(true)
    client.terminal.emitWaiting('term-2', 'Claude Code')
    expect(alerts.getState()).toHaveLength(1)
    expect(terminal.getState().waiting).toEqual(['term-2'])
    expect(client.notifications.notify).not.toHaveBeenCalled()
  })

  it('on the active tab of another view alerts too', async () => {
    const { terminal, alerts } = await twoTabs()
    hasFocus.mockReturnValue(true)
    terminal.setDeskVisible(false)
    client.terminal.emitWaiting('term-1', 'Claude Code')
    expect(alerts.getState()).toHaveLength(1)
    expect(terminal.getState().waiting).toEqual(['term-1'])
  })

  it('ignores a tab that is gone', async () => {
    const { alerts } = await twoTabs()
    client.terminal.emitWaiting('term-9', 'Claude Code')
    expect(alerts.getState()).toEqual([])
  })
})

describe('coming back to the tab', () => {
  it('selecting it clears its mark and alert', async () => {
    const { terminal, alerts } = await twoTabs()
    client.terminal.emitWaiting('term-2', 'Claude Code')
    terminal.select('term-2')
    expect(terminal.getState().waiting).toEqual([])
    expect(alerts.getState()).toEqual([])
  })

  it('typing in it clears its mark and alert', async () => {
    const { terminal, alerts } = await twoTabs()
    client.terminal.emitWaiting('term-2', 'Claude Code')
    terminal.typed('term-2')
    expect(terminal.getState().waiting).toEqual([])
    expect(alerts.getState()).toEqual([])
  })

  it('returning to the window on it clears them', async () => {
    const { terminal, alerts } = await twoTabs()
    terminal.setDeskVisible(true)
    client.terminal.emitWaiting('term-1', 'Claude Code')
    expect(alerts.getState()).toHaveLength(1)
    hasFocus.mockReturnValue(true)
    window.dispatchEvent(new Event('focus'))
    expect(terminal.getState().waiting).toEqual([])
    expect(alerts.getState()).toEqual([])
  })

  it('going back to Desk on it clears them', async () => {
    const { terminal, alerts } = await twoTabs()
    hasFocus.mockReturnValue(true)
    client.terminal.emitWaiting('term-1', 'Claude Code')
    expect(alerts.getState()).toHaveLength(1)
    terminal.setDeskVisible(true)
    expect(terminal.getState().waiting).toEqual([])
    expect(alerts.getState()).toEqual([])
  })

  it('closing the tab clears them', async () => {
    const { terminal, alerts } = await twoTabs()
    client.terminal.emitWaiting('term-2', 'Claude Code')
    await terminal.closeSession('term-2')
    expect(terminal.getState().waiting).toEqual([])
    expect(alerts.getState()).toEqual([])
  })
})

describe('starting', () => {
  it('drops the alert of a tab that went away while nobody listened', async () => {
    const { terminal, alerts } = await twoTabs()
    client.terminal.emitWaiting('term-2', 'Claude Code')
    stop()
    await terminal.closeSession('term-2')
    expect(alerts.getState()).toHaveLength(1)
    stop = alerts.start()
    expect(alerts.getState()).toEqual([])
  })
})

describe('opening a target', () => {
  it('a notification click selects the tab', async () => {
    const { terminal } = await twoTabs()
    client.emitOpen({ kind: 'terminal', terminalId: 'term-2' })
    expect(terminal.getState().activeId).toBe('term-2')
  })

  it('a tab that is gone opens nothing', async () => {
    const { terminal, openTarget } = await twoTabs()
    const before = terminal.getState()
    openTarget({ kind: 'terminal', terminalId: 'term-9' })
    openTarget({ kind: 'terminal' })
    expect(terminal.getState().activeId).toBe(before.activeId)
    expect(terminal.getState().reveal).toBe(before.reveal)
  })
})

describe('the alert list', () => {
  const alert = (key: string) => ({ key, title: key, body: '', target: { kind: 'task' as const } })

  it('keeps the newest three', async () => {
    const { alerts } = await stores()
    for (const key of ['a', 'b', 'c', 'd']) alerts.raise(alert(key))
    expect(alerts.getState().map((a) => a.key)).toEqual(['b', 'c', 'd'])
  })

  it('does not repeat a key or its notification', async () => {
    const { alerts } = await stores()
    alerts.raise(alert('a'))
    alerts.raise(alert('a'))
    expect(alerts.getState()).toHaveLength(1)
    expect(client.notifications.notify).toHaveBeenCalledTimes(1)
  })

  it('dismisses one and by predicate', async () => {
    const { alerts } = await stores()
    for (const key of ['a', 'b', 'c']) alerts.raise(alert(key))
    alerts.dismiss('a')
    alerts.dismissWhere((a) => a.key === 'b')
    expect(alerts.getState().map((a) => a.key)).toEqual(['c'])
  })
})


describe('background worktrees', () => {
  async function background() {
    const s = await stores()
    s.terminal.setWorktrees([{ path: '/w/a', main: true }, { path: '/w/b', main: false }])
    await s.terminal.openTab('claude', 80, 24, undefined, undefined, '/w/a')
    await s.terminal.openTab('claude', 80, 24, undefined, undefined, '/w/b')
    return s
  }

  it('clicking a waiting alert of another worktree selects that worktree', async () => {
    const { terminal, alerts, openTarget } = await background()
    client.terminal.emitWaiting('term-1', 'Claude Code')
    openTarget(alerts.getState()[0].target)
    expect(terminal.getState()).toMatchObject({ selected: '/w/a', activeId: 'term-1' })
    expect(alerts.getState()).toEqual([])
  })

  it('a waiting agent in a background worktree still raises the alert and the macOS notification', async () => {
    const { terminal, alerts } = await background()
    terminal.setDeskVisible(true)
    client.terminal.emitWaiting('term-1', 'Claude Code')
    expect(terminal.getState()).toMatchObject({ selected: '/w/b', waiting: ['term-1'] })
    expect(alerts.getState()[0].target).toEqual({ kind: 'terminal', terminalId: 'term-1' })
    expect(client.notifications.notify).toHaveBeenCalledWith('Claude Code is waiting', 'Claude Code', { kind: 'terminal', terminalId: 'term-1' })
  })
})

describe('split pane visibility', () => {
  it('a visible pane that is not focused raises no alert', async () => {
    const { terminal, alerts } = await stores()
    await terminal.openTab('claude')
    await terminal.split('row')
    hasFocus.mockReturnValue(true)
    terminal.setDeskVisible(true)
    client.terminal.emitWaiting('term-1', 'Claude Code')
    expect(terminal.getState().activeId).toBe('term-2')
    expect(terminal.getState().waiting).toEqual([])
    expect(alerts.getState()).toEqual([])
    expect(client.notifications.notify).not.toHaveBeenCalled()
  })

  it.each(['another tab', 'hidden Desk'])('a pane in %s raises an alert and all visible marks clear together on return', async (hidden) => {
    const { terminal, alerts } = await stores()
    await terminal.openTab('claude')
    await terminal.split('row')
    if (hidden === 'another tab') await terminal.openTab('codex')
    hasFocus.mockReturnValue(true)
    terminal.setDeskVisible(hidden === 'another tab')
    client.terminal.emitWaiting('term-1', 'Claude Code')
    client.terminal.emitWaiting('term-2', 'Shell')
    expect(terminal.getState().waiting).toEqual(['term-1', 'term-2'])
    expect(alerts.getState()).toHaveLength(2)
    terminal.select('term-1')
    terminal.setDeskVisible(true)
    expect(terminal.getState().waiting).toEqual([])
    expect(alerts.getState()).toEqual([])
  })
})

it('an agent in another project names that project and its notification reveals its tab', async () => {
  const { alerts, terminal } = await stores()
  terminal.setProject('P1')
  terminal.setWorktrees([{ path: '/p1', main: true }], 'P1')
  await terminal.openTab('claude', 80, 24, undefined, undefined, '/p1')
  terminal.setProject('P2')
  alerts.setProjectName((key) => key === 'P1' ? 'delfin' : 'oikos')
  const go = vi.fn((key: string) => terminal.setProject(key))
  alerts.setNavigate(go)
  client.terminal.emitWaiting('term-1', 'Claude Code')
  expect(alerts.getState()[0].body).toBe('delfin · Claude Code')
  expect(client.notifications.notify).toHaveBeenCalledWith('Claude Code is waiting', 'delfin · Claude Code', { kind: 'terminal', terminalId: 'term-1' })
  client.emitOpen({ kind: 'terminal', terminalId: 'term-1' })
  expect(go).toHaveBeenCalledWith('P1')
  expect(terminal.getState()).toMatchObject({ project: 'P1', selected: '/p1', activeId: 'term-1' })
  expect(client.terminal.close).not.toHaveBeenCalled()
})

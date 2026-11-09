/** Release regressions: expectations stay active, including review findings not yet fixed. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSession, TerminalInfo } from '../client/types'
import { installFakeClient } from '../test/fakeClient'
import { agentSessions, resetAgentSessionsStore } from '../store/agentSessions'
import { alerts, resetAlertsStore } from '../store/alerts'
import { resetTerminalStore, terminal } from '../store/terminal'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}
const info = (id: string): TerminalInfo => ({ id, cli: 'claude', title: 'Claude Code', active: true, worktree: '/repo' })
const session: AgentSession = {
  id: 'qa-session-1', agent: 'claude', dir: '/repo', dirExists: true,
  firstPrompt: 'Synthetic QA prompt', lastReply: 'Synthetic QA reply', messages: 2, subagents: 0, model: 'qa',
  startedAt: '2000-01-01T00:00:00Z', updatedAt: '2000-01-01T00:00:00Z', modifiedAt: '2000-01-01T00:00:00Z',
}
let client: ReturnType<typeof installFakeClient>
beforeEach(() => {
  client = installFakeClient()
  resetTerminalStore(); resetAgentSessionsStore(); resetAlertsStore()
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
})
afterEach(() => vi.restoreAllMocks())

describe('QA release: asynchronous terminal lifetime', () => {
  it('sign-out/expired authentication cannot resurrect a shell whose open was pending', async () => {
    terminal.setProject('P1')
    const opening = deferred<TerminalInfo>()
    client.terminal.open.mockReturnValueOnce(opening.promise)
    const pending = terminal.openTab('claude')
    await terminal.closeAll()
    terminal.setProject('')
    opening.resolve(info('late-shell'))
    await pending
    expect(terminal.getState().tabs).toEqual([])
    expect(terminal.getState().views.P1).toBeUndefined()
    expect(client.terminal.close).toHaveBeenCalledWith('late-shell')
  })

  it('leaving a project cannot resurrect its pending shell or close another project', async () => {
    terminal.setProject('P1')
    const opening = deferred<TerminalInfo>()
    client.terminal.open.mockReturnValueOnce(opening.promise)
    const pending = terminal.openTab('claude')
    terminal.setProject('P2')
    await terminal.openTab('')
    const surviving = terminal.getState().activeId
    await terminal.closeProject('P1')
    opening.resolve(info('late-project-shell'))
    await pending
    expect(terminal.getState().tabs.map((t) => t.id)).toEqual([surviving])
    expect(client.terminal.close.mock.calls).toEqual([['late-project-shell']])
  })

  it('a shell opened in the background can exit before its first view is mounted', async () => {
    terminal.setProject('P1')
    const opening = deferred<TerminalInfo>()
    client.terminal.open.mockReturnValueOnce(opening.promise)
    const pending = terminal.openTab('claude')
    terminal.setProject('P2')
    // Real transport can emit exit before the bridge's open promise returns.
    client.terminalRouter.exit('never-mounted', 0)
    opening.resolve(info('never-mounted'))
    await pending
    await Promise.resolve()
    expect(terminal.getState().tabs).toEqual([])
    expect(terminal.getState().project).toBe('P2')
  })

  it('ordinary navigation preserves every live session and background waiting stays scoped', async () => {
    const stop = alerts.start()
    try {
      terminal.setProject('P1'); await terminal.openTab('claude')
      terminal.setProject('P2'); await terminal.openTab('')
      alerts.setProjectName((key) => key === 'P1' ? 'delfin' : 'oikos')
      alerts.setNavigate((key) => terminal.setProject(key))
      client.terminal.emitWaiting('term-1', 'Claude Code')
      expect(alerts.getState()[0].body).toBe('delfin · Claude Code')
      const p2 = terminal.getState().layouts
      terminal.setProject(''); terminal.setProject('P2')
      expect(terminal.getState().layouts).toBe(p2)
      expect(terminal.getState().tabs).toHaveLength(2)
      expect(client.terminal.close).not.toHaveBeenCalled()
      expect(client.projects.close).not.toHaveBeenCalled()
    } finally { stop() }
  })
})

describe('QA release: resume lifecycle', () => {
  it('two rapid Resume actions open one PTY', async () => {
    const opening = deferred<TerminalInfo>()
    client.terminal.resume.mockReturnValueOnce(opening.promise)
    const first = agentSessions.open(session)
    const second = agentSessions.open(session)
    // Both requests traverse CLI detection, fresh mtime and workspace resolution.
    for (let tick = 0; tick < 8; tick++) await Promise.resolve()
    opening.resolve(info('resumed-once'))
    await Promise.all([first, second])
    expect(client.terminal.resume).toHaveBeenCalledTimes(1)
    expect(terminal.getState().tabs).toHaveLength(1)
  })

  it('a pending Resume cannot navigate or re-add a session after sign-out', async () => {
    terminal.setProject('P1')
    client.projects.folders['/repo'] = 'P1'
    const opening = deferred<TerminalInfo>()
    client.terminal.resume.mockReturnValueOnce(opening.promise)
    const navigate = vi.fn()
    alerts.setNavigate(navigate)
    const pending = agentSessions.openConfirmed(session)
    await Promise.resolve()
    expect(client.terminal.resume).toHaveBeenCalledTimes(1)
    await terminal.closeAll(); terminal.setProject('')
    opening.resolve(info('late-resume'))
    await pending
    expect(terminal.getState().tabs).toEqual([])
    expect(navigate).not.toHaveBeenCalled()
    expect(client.terminal.close).toHaveBeenCalledWith('late-resume')
  })

  it('a loaded session list ignores stale responses when Refresh requests finish out of order', async () => {
    const older = deferred<AgentSession[]>()
    const newer = deferred<AgentSession[]>()
    client.agentSessions.list.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    const one = agentSessions.load(), two = agentSessions.load()
    newer.resolve([{ ...session, lastReply: 'newest' }]); await two
    older.resolve([{ ...session, lastReply: 'stale' }]); await one
    expect(agentSessions.getState().list[0].lastReply).toBe('newest')
  })
})

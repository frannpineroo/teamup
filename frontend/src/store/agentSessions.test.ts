import { beforeEach, expect, it, vi } from 'vitest'
import { installFakeClient } from '../test/fakeClient'
import { agentSessions, resetAgentSessionsStore } from './agentSessions'
import { resetTerminalStore, terminal } from './terminal'
vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())
let client: ReturnType<typeof installFakeClient>
beforeEach(() => { client = installFakeClient(); resetTerminalStore(); resetAgentSessionsStore() })
it('load fills the list', async () => {
  client.agentSessions.stored = [sample()]
  await agentSessions.load()
  expect(agentSessions.getState()).toMatchObject({ status: 'ready', list: [sample()] })
  expect(client.agentSessions.list).toHaveBeenCalledTimes(1)
})
it('an agent tab ending reloads a loaded list', async () => {
  await terminal.openTab('claude'); await agentSessions.load()
  const stop = agentSessions.start()
  terminal.exited('term-1')
  expect(client.agentSessions.list).toHaveBeenCalledTimes(2); stop()
})
it('a shell tab ending does not reload', async () => {
  await terminal.openTab(''); await agentSessions.load()
  const stop = agentSessions.start()
  terminal.exited('term-1')
  expect(client.agentSessions.list).toHaveBeenCalledTimes(1); stop()
})

const sample = (changes: Partial<import('../client/types').AgentSession> = {}): import('../client/types').AgentSession => ({ id: 'abc-123', agent: 'claude', dir: '/loose', dirExists: true, firstPrompt: 'Hello', lastReply: 'Hi', messages: 2, subagents: 0, model: '', startedAt: '2000-01-01T00:00:00Z', updatedAt: '2000-01-01T00:00:00Z', modifiedAt: '2000-01-01T00:00:00Z', ...changes })
it('a loose worktree of another project resumes there without closing anything', async () => {
  const { alerts } = await import('./alerts')
  terminal.setProject('P2'); await terminal.openTab('claude')
  client.projects.folders['/loose'] = 'P1'
  const go = vi.fn((project: string) => terminal.setProject(project)); alerts.setNavigate(go)
  expect(await agentSessions.open(sample())).toBe('opened')
  expect(client.terminal.resume).toHaveBeenCalledWith('P1', 'claude', 'abc-123', '/loose', 80, 24)
  expect(go).toHaveBeenCalledWith('P1')
  expect(terminal.getState().activeId).toBe('term-2')
  expect(client.terminal.close).not.toHaveBeenCalled(); expect(client.projects.close).not.toHaveBeenCalled()
})
it('an open session reveals its tab in another project and never asks', async () => {
  const { alerts } = await import('./alerts')
  terminal.addTab({ id: 'resumed', cli: 'claude', title: 'Claude Code', active: true, worktree: '/loose' }, 'P1', { session: 'abc-123' })
  terminal.setProject('P2')
  const go = vi.fn((project: string) => terminal.setProject(project)); alerts.setNavigate(go)
  client.agentSessions.modifiedDates['claude:abc-123'] = new Date().toISOString()
  expect(await agentSessions.open(sample())).toBe('revealed')
  expect(go).toHaveBeenCalledWith('P1'); expect(client.agentSessions.modified).not.toHaveBeenCalled()
  expect(client.terminal.resume).not.toHaveBeenCalled(); expect(client.terminal.close).not.toHaveBeenCalled()
})
it('a folder of no project goes to Other terminals of the current project', async () => {
  terminal.setProject('P1'); terminal.setWorktrees([{ path: '/repo', main: true }], 'P1')
  expect(await agentSessions.open(sample())).toBe('opened')
  expect(client.terminal.resume).toHaveBeenCalledWith('P1', 'claude', 'abc-123', '/loose', 80, 24)
  expect(terminal.getState().selected).toBe('other')
})
it('a deleted Claude Code folder is blocked and a missing CLI is blocked', async () => {
  expect(await agentSessions.open(sample({ dirExists: false }))).toBe('blocked')
  expect(await agentSessions.open(sample({ agent: 'codex' }))).toBe('blocked')
  expect(client.terminal.resume).not.toHaveBeenCalled()
})
it('a deleted Codex folder sends the original dir to the bridge for fallback', async () => {
  client.terminalClis.clis.find((c) => c.id === 'codex')!.installed = true
  terminal.setProject('P1')
  expect(await agentSessions.open(sample({ agent: 'codex', dirExists: false }))).toBe('opened')
  expect(client.terminal.resume).toHaveBeenCalledWith('P1', 'codex', 'abc-123', '/loose', 80, 24)
})
it('a session changed in the last minute asks using a fresh modified date', async () => {
  client.agentSessions.modifiedDates['claude:abc-123'] = new Date(Date.now() - 20_000).toISOString()
  expect(await agentSessions.open(sample())).toBe('confirm')
  expect(client.terminal.resume).not.toHaveBeenCalled()
  expect(await agentSessions.openConfirmed(sample())).toBe('opened')
})
it('bridge errors appear as terminal errors', async () => {
  client.terminal.resume.mockRejectedValueOnce(new Error('Resume failed'))
  expect(await agentSessions.open(sample())).toBe('blocked')
  expect(terminal.getState().error?.message).toBe('Resume failed')
})

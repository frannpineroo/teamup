import { beforeEach, expect, it, vi } from 'vitest'
import { installFakeClient } from '../test/fakeClient'
import { agentSessions, resetAgentSessionsStore } from './agentSessions'
import { resetTerminalStore, terminal } from './terminal'
vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())
let client: ReturnType<typeof installFakeClient>
beforeEach(() => { client = installFakeClient(); resetTerminalStore(); resetAgentSessionsStore() })
it('load fills the list', async () => {
  await agentSessions.load()
  expect(agentSessions.getState()).toMatchObject({ status: 'ready', list: [] })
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

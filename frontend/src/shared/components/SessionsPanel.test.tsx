import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { AgentSession } from '../../client/types'
import { installFakeClient } from '../../test/fakeClient'
import { resetTerminalStore, terminal } from '../../store/terminal'
import { resetAgentSessionsStore } from '../../store/agentSessions'
import { SessionsPanel } from './SessionsPanel'
vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
let client: ReturnType<typeof installFakeClient>
const sample = (id: string, changes: Partial<AgentSession> = {}): AgentSession => ({ id, agent: 'claude', dir: '/repo', dirExists: true, firstPrompt: `Question ${id}`, lastReply: `Answer ${id}`, messages: 1, subagents: 1, model: 'model-test', startedAt: '2026-11-08T10:00:00Z', updatedAt: '2026-11-08T11:00:00Z', modifiedAt: '2026-11-08T11:00:00Z', ...changes })
beforeEach(() => {
  client = installFakeClient(); resetTerminalStore(); resetAgentSessionsStore()
  terminal.setWorktrees([{ path: '/repo', main: true }], '')
  client.agentSessions.stored = [sample('abc')]
})
it('opening the tab loads sessions and opens on Worktree', async () => {
  render(<SessionsPanel />)
  expect(await screen.findByText('Question abc')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Worktree' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('1 message')).toBeTruthy(); expect(screen.getByText('1 subagent')).toBeTruthy(); expect(screen.getByText('model-test')).toBeTruthy()
})
it('without a clone opens on All and disables Worktree and Project without asking to link', async () => {
  terminal.setWorktrees([], ''); render(<SessionsPanel />)
  await screen.findByText('Question abc')
  expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: 'Worktree' })).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: 'Project' })).toHaveProperty('disabled', true)
  expect(screen.queryByText('Link this project to your local repository')).toBeNull()
})
it('shows 50 and Show more adds 50', async () => {
  client.agentSessions.stored = Array.from({ length: 110 }, (_, i) => sample(`${i}`))
  render(<SessionsPanel />); await screen.findByText('110 of 110 sessions')
  expect(document.querySelectorAll('.session-row')).toHaveLength(50)
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
  expect(document.querySelectorAll('.session-row')).toHaveLength(100)
})
it('counts filtered sessions within the scope', async () => {
  client.agentSessions.stored = Array.from({ length: 12 }, (_, i) => sample(`${i}`, { firstPrompt: i < 3 ? 'needle' : 'other' }))
  render(<SessionsPanel />); await screen.findByText('12 of 12 sessions')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'needle' } })
  expect(screen.getByText('3 of 12 sessions')).toBeTruthy()
})
it('expanding shows full texts, folder and id, and Copy session ID writes the id', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  render(<SessionsPanel />); await screen.findByText('Question abc')
  fireEvent.click(screen.getByRole('button', { name: 'Expand session' }))
  expect(screen.getByText('/repo')).toBeTruthy(); expect(screen.getByText('abc')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Session actions' }))
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Copy session ID' }))
  expect(writeText).toHaveBeenCalledWith('abc')
})
it('Refresh reloads', async () => {
  render(<SessionsPanel />); await screen.findByText('Question abc')
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' })))
  await waitFor(() => expect(client.agentSessions.list).toHaveBeenCalledTimes(2))
})

it('an open session shows its live state and a closed session has none', async () => {
  const { alerts } = await import('../../store/alerts')
  const stop = alerts.start()
  terminal.addTab({ id: 'live', cli: 'claude', title: 'Claude Code', active: true, worktree: '/repo' }, '', { session: 'abc' })
  render(<SessionsPanel />); await screen.findByText('Question abc')
  act(() => client.terminal.emitState('live', 'working'))
  expect(screen.getByRole('img', { name: 'Working' })).toBeTruthy()
  act(() => terminal.exited('live'))
  expect(screen.queryByRole('img', { name: 'Working' })).toBeNull(); stop()
})
it('Folder deleted and Codex not installed rows do not open', async () => {
  client.agentSessions.stored = [sample('gone', { dirExists: false }), sample('codex', { agent: 'codex' })]
  render(<SessionsPanel />)
  await screen.findByText('Folder deleted'); await screen.findByText('Codex not installed')
  expect(screen.getByRole('button', { name: 'Question gone' })).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: 'Question codex' })).toHaveProperty('disabled', true)
  expect(client.terminal.resume).not.toHaveBeenCalled()
})
it('confirming Resume opens the tab and the menu uses the same action', async () => {
  client.agentSessions.modifiedDates['claude:abc'] = new Date().toISOString()
  render(<SessionsPanel />); await screen.findByText('Question abc')
  fireEvent.click(screen.getByRole('button', { name: 'Session actions' }))
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Resume' }))
  expect(await screen.findByText('This session changed less than a minute ago and may be open in another terminal. Resume it anyway?')).toBeTruthy()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Resume' })))
  expect(client.terminal.resume).toHaveBeenCalledWith('', 'claude', 'abc', '/repo', 80, 24)
  expect(client.terminal.close).not.toHaveBeenCalled()
})

it('Other terminals selected opens on All', async () => {
  await terminal.openTab('', 80, 24, undefined, undefined, '/unrelated')
  render(<SessionsPanel />)
  await screen.findByText('Question abc')
  expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: 'Worktree' })).toHaveProperty('disabled', true)
})
it('a row shows plural message and subagent counts', async () => {
  client.agentSessions.stored = [sample('abc', { messages: 3, subagents: 2 })]
  render(<SessionsPanel />)
  expect(await screen.findByText('3 messages')).toBeTruthy()
  expect(screen.getByText('2 subagents')).toBeTruthy()
})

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

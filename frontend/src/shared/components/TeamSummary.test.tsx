import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SummariesResponse } from '../../types'
import type { SnapshotDTO } from '../../client/types'
import { bootWorkspace, freshClient } from '../../test/boot'
import { pullRequest, task, thread } from '../../test/builders'
import type { FakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const generatedAt = '2026-11-19T10:00:00.000Z'
const summary = (scope: string, subjectId: string, headline: string, status = 'fresh') => ({
  scope, subjectId, headline, bullets: [], status, generatedAt, model: 'fake',
})
const attention = (source: { type: string; id: string }, reason = 'Needs a look', kind = 'agent_waiting') => ({ kind, reason, severity: 'high', source, createdAt: generatedAt })
const response = (overrides: Partial<SummariesResponse> = {}): SummariesResponse => ({
  enabled: true,
  team: summary('team', 'ws-1', 'Team is moving.'),
  attention: [],
  branches: [],
  agents: [],
  ...overrides,
})
type RunTarget = { terminalId: string; taskId: string; status: string }
function setRunTargets(client: FakeClient, targets: Record<string, RunTarget | null>) {
  Object.assign(client, { agentRunTargets: targets })
}

async function boot(prepare?: (client: FakeClient) => void, data = response(), snapshot: Partial<SnapshotDTO> = {}) {
  const client = await freshClient()
  const summaries = vi.spyOn(client, 'summaries')
  client.summariesResponse = data
  prepare?.(client)
  const context = await bootWorkspace({ ...snapshot, tasks: [task('task-42', { seq: 42, title: 'Login', status: 'in_progress', branch: 'feat/login' }), ...(snapshot.tasks ?? [])] }, async () => {
    const { Overview } = await import('../../views/Overview')
    return <Overview />
  }, { client })
  await act(async () => {
    await vi.waitFor(() => expect(summaries).toHaveBeenCalled())
    await vi.waitFor(() => expect(client.worktrees.list).toHaveBeenCalled())
  })
  return { get store() { return context.store }, client, summaries }
}

afterEach(async () => {
  vi.useRealTimers()
  const { resetTerminalStore } = await import('../../store/terminal')
  resetTerminalStore()
  const { resetWorktreesStore } = await import('../../store/worktrees')
  resetWorktreesStore()
})

describe('TeamSummary', () => {
  it('renders attention before branches and agents', async () => {
    await boot(undefined, response({
      attention: [attention({ type: 'task', id: 'task-42' })],
      branches: [summary('branch', 'feat/login', 'Branch summary')],
      agents: [summary('agent', 'run-1', 'Agent summary')],
    }))
    const card = screen.getByRole('region', { name: 'Team summary' })
    const headings = within(card).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(headings).toEqual(['Needs attention', 'Branches', 'Agents'])
  })

  it('shows generated time with exact tooltip', async () => {
    await boot()
    const time = screen.getByText(/^generated /)
    expect(time.getAttribute('title')).toBe(new Date(generatedAt).toLocaleString())
  })

  it('shows generated time relative to now in the right unit', async () => {
    const fiftyMinutesAgo = new Date(Date.now() - 50 * 60 * 1000).toISOString()
    await boot(undefined, response({ team: { ...summary('team', 'ws-1', 'Team is moving.'), generatedAt: fiftyMinutesAgo } }))
    expect(screen.getByText('generated 50 minutes ago')).toBeTruthy()
  })

  it('shows updating while a summary is stale', async () => {
    await boot(undefined, response({ team: summary('team', 'ws-1', 'Still here', 'stale') }))
    expect(screen.getByText('updating…')).toBeTruthy()
    expect(screen.getByText('Still here')).toBeTruthy()
  })

  it('uses actual run status and deterministic attention kinds for agent labels', async () => {
    const data = response({
      attention: [
        attention({ type: 'agent_run', id: 'run-2' }, 'Waiting', 'agent_waiting'),
        attention({ type: 'agent_run', id: 'run-3' }, 'Blocked', 'agent_blocked'),
      ],
      agents: [
        summary('agent', 'run-1', 'Model says Done, but run is active'),
        summary('agent', 'run-2', 'Model says working'),
        summary('agent', 'run-3', 'Model says done'),
        summary('agent', 'run-4', 'Model says active'),
        summary('agent', 'run-5', 'Model says active too'),
      ],
    })
    await boot((c) => setRunTargets(c, {
      'run-1': { terminalId: 'terminal-1', taskId: 'task-42', status: 'running' },
      'run-2': null,
      'run-3': null,
      'run-4': { terminalId: 'terminal-4', taskId: 'task-42', status: 'succeeded' },
      'run-5': { terminalId: 'terminal-5', taskId: 'task-42', status: 'cancelled' },
    }), data)
    await vi.waitFor(() => {
      for (const label of ['Working', 'Waiting for you', 'Blocked', 'Done', 'Closed']) {
        expect(screen.getByText(`· ${label}`)).toBeTruthy()
      }
    })
    const rowText = (headline: string) => screen.getByText(headline).parentElement?.textContent ?? ''
    expect(rowText('Model says Done, but run is active')).toBe('Model says Done, but run is active · Working')
    expect(rowText('Model says working')).toBe('Model says working · Waiting for you')
    expect(rowText('Model says done')).toBe('Model says done · Blocked')
    expect(rowText('Model says active')).toBe('Model says active · Done')
    expect(rowText('Model says active too')).toBe('Model says active too · Closed')
  })

  it('refreshes an agent status when its summary event arrives', async () => {
    const data = response({ agents: [summary('agent', 'run-1', 'Agent on the branch')] })
    const { client } = await boot((c) => setRunTargets(c, {
      'run-1': { terminalId: 'terminal-1', taskId: 'task-42', status: 'running' },
    }), data)
    await vi.waitFor(() => expect(screen.getByText('· Working')).toBeTruthy())
    client.agentRunTargets['run-1'] = { terminalId: 'terminal-1', taskId: 'task-42', status: 'paused' }
    client.summariesResponse = response({ agents: [summary('agent', 'run-1', 'Agent on the branch')] })
    act(() => client.emitSummary({ workspaceId: 'ws-1', scope: 'agent', subjectId: 'run-1', status: 'fresh', generatedAt }))
    expect(await screen.findByText('· Waiting for you')).toBeTruthy()
  })

  it('uses persisted agent status and task fallback without a local run target', async () => {
    const data = response({
      team: { ...summary('team', 'ws-1', 'Team headline'), bullets: [{ text: 'Last run', source: { type: 'agent_run', id: 'run-cold' } }] },
      agents: [{ ...summary('agent', 'run-cold', 'Model says Working'), agentStatus: 'succeeded', taskId: 'task-42' }],
    })
    const context = await boot((c) => setRunTargets(c, { 'run-cold': null }), data)
    expect(screen.getByText('Model says Working').parentElement?.textContent).toBe('Model says Working · Done')
    fireEvent.click(await screen.findByRole('button', { name: 'Open agent run Last run' }))
    expect(context.store.taskId).toBe('task-42')
  })

  it('keeps the last text and shows could not update after failure', async () => {
    await boot(undefined, response({ team: summary('team', 'ws-1', 'Last good text', 'failed') }))
    expect(screen.getByText("couldn't update")).toBeTruthy()
    expect(screen.getByText('Last good text')).toBeTruthy()
  })

  it('hides when summaries are disabled', async () => {
    await boot(undefined, response({ enabled: false }))
    expect(screen.queryByRole('region', { name: 'Team summary' })).toBeNull()
  })

  it.each([
    ['no team summary', null],
    ['team has no generated time', { ...summary('team', 'ws-1', 'Not generated'), generatedAt: null }],
  ])('shows how to start when %s', async (_label, team) => {
    await boot(undefined, response({ team }))
    expect(screen.getByText('Start an agent or link a task to a branch to see a summary')).toBeTruthy()
    expect(screen.queryByText('Writing the first summary…')).toBeNull()
  })

  it('shows Writing the first summary when the team is stale and never generated', async () => {
    await boot(undefined, response({ team: { ...summary('team', 'ws-1', ''), status: 'stale', generatedAt: null } }))
    expect(screen.getByText('Writing the first summary…')).toBeTruthy()
    expect(screen.getByText('updating…')).toBeTruthy()
    expect(screen.queryByText('Start an agent or link a task to a branch to see a summary')).toBeNull()
  })

  it('shows Couldn\'t write the first summary when the team failed and never generated', async () => {
    await boot(undefined, response({ team: { ...summary('team', 'ws-1', ''), status: 'failed', generatedAt: null } }))
    expect(screen.getByText("Couldn't write the first summary")).toBeTruthy()
    expect(screen.getByText("couldn't update")).toBeTruthy()
    expect(screen.queryByText('Start an agent or link a task to a branch to see a summary')).toBeNull()
  })

  it('source links open tasks, PRs, messages, local branches and matching local agent tabs', async () => {
    const data = response({
      attention: [
        attention({ type: 'task', id: 'task-42' }, 'Task source'),
        attention({ type: 'pr', id: 'pr-12' }, 'PR source'),
        attention({ type: 'message', id: 'message-1' }, 'Message source'),
        attention({ type: 'branch', id: 'feat/login' }, 'Branch source'),
        attention({ type: 'agent_run', id: 'run-1' }, 'Run source'),
      ],
    })
    const context = await boot((c) => {
      c.worktrees.stored = [{ path: '/repo.worktrees/feat-login', name: 'feat/login', branch: 'feat/login', head: 'abc', main: false, taskId: 'task-42' }]
      setRunTargets(c, { 'run-1': { terminalId: 'terminal-1', taskId: 'task-42', status: 'paused' } })
    }, data, { pullRequests: [pullRequest('pr-12', { number: 12, taskId: 'task-42', branch: 'feat/login' })], threads: [thread('thread-task-task-42', 'task')], messages: [{ id: 'message-1', threadId: 'thread-task-task-42', authorId: 'user-1', authorKind: 'user', body: 'hello', createdAt: generatedAt }] })
    const { terminal } = await import('../../store/terminal')
    act(() => {
      terminal.setProject('ws-1')
      terminal.addTab({ id: 'terminal-1', cli: 'claude', title: 'Claude Code', active: false, worktree: '/repo.worktrees/feat-login', taskId: 'task-42' }, 'ws-1')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Open task Task source' }))
    expect(context.store.taskId).toBe('task-42')
    fireEvent.click(screen.getByRole('button', { name: 'Open PR PR source' }))
    expect(context.store.taskId).toBe('task-42')
    fireEvent.click(screen.getByRole('button', { name: 'Open message Message source' }))
    expect(context.store.taskId).toBe('task-42')
    fireEvent.click(screen.getByRole('button', { name: 'Open branch Branch source' }))
    await vi.waitFor(() => expect(context.client.worktrees.select).toHaveBeenCalledWith('ws-1', '/repo.worktrees/feat-login'))
    fireEvent.click(await screen.findByRole('button', { name: 'Open agent run Run source' }))
    expect(terminal.getState().activeId).toBe('terminal-1')
  })

  it('agent run without a local terminal opens its mapped task', async () => {
    const data = response({
      attention: [attention({ type: 'agent_run', id: 'run-1' }, 'Agent source')],
      agents: [summary('agent', 'run-1', 'Agent summary')],
    })
    const context = await boot((c) => setRunTargets(c, { 'run-1': { terminalId: 'closed-terminal', taskId: 'task-42', status: 'paused' } }), data)
    fireEvent.click(await screen.findByRole('button', { name: 'Open agent run Agent source' }))
    expect(context.store.taskId).toBe('task-42')
  })

  it('does not treat an agent run ID as a task ID when there is no mapping', async () => {
    await boot((c) => setRunTargets(c, { 'run-unmapped': null }), response({ attention: [attention({ type: 'agent_run', id: 'run-unmapped' }, 'Unmapped run')] }))
    expect(screen.queryByRole('button', { name: 'Open agent run Unmapped run' })).toBeNull()
    expect(screen.getByText('Unmapped run')).toBeTruthy()
  })

  it('refetches on the matching summary event without a page reload', async () => {
    const { client, summaries } = await boot()
    const next = response({ team: summary('team', 'ws-1', 'Updated without reload') })
    client.summariesResponse = next
    act(() => client.emitSummary({ workspaceId: 'ws-1', scope: 'team', subjectId: 'ws-1', status: 'fresh', generatedAt }))
    expect(await screen.findByText('Updated without reload')).toBeTruthy()
    expect(summaries).toHaveBeenCalledTimes(2)
  })
})

import { describe, expect, it } from 'vitest'
import type { TerminalTab } from '../store/terminal'
import { agentName, tabTitle } from './tabTitle'

const tab: TerminalTab = { project: '', openedAt: 0, id: 'one', cli: 'claude', title: '#12 · Claude Code', name: 'Old task', named: false, active: false }
describe('automatic terminal titles', () => {
  it('uses agent and worktree without a task', () => expect(tabTitle(tab, 'login')).toBe('Claude Code · login'))
  it('follows the current task title', () => {
    const tasked = { ...tab, taskId: 'task-12' }
    expect(tabTitle(tasked, 'login', 'Fix login')).toBe('Fix login')
    expect(tabTitle(tasked, 'login', 'Fix authentication')).toBe('Fix authentication')
  })
  it('keeps a manual name over task and worktree titles', () => {
    expect(tabTitle({ ...tab, named: true, name: 'My agent', taskId: 'task-12' }, 'login', 'Fix login')).toBe('My agent')
    expect(tabTitle({ ...tab, named: true, name: 'My agent' }, 'login')).toBe('My agent')
  })
  it('uses the agent alone on Home', () => expect(tabTitle({ ...tab, cli: 'codex', title: 'Codex' })).toBe('Codex'))
  it('calls a numbered shell Shell', () => expect(agentName({ ...tab, cli: '', title: '#12' })).toBe('Shell'))
})

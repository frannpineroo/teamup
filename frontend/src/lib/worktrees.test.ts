import { describe, expect, it } from 'vitest'
import type { Worktree } from '../client/types'
import type { TerminalTab } from '../store/terminal'
import type { Member } from '../types'
import { isWorking, othersOnTask, presenceWorktrees, teamWorktrees, worksOn } from './worktrees'

const worktree = (path: string, overrides: Partial<Worktree> = {}): Worktree => ({
  path,
  name: path,
  branch: `${path}-branch`,
  head: 'sha',
  main: false,
  ...overrides,
})
const tab = (worktree: string, overrides: Partial<TerminalTab> = {}): TerminalTab => ({
  id: 't',
  cli: '',
  title: 'Shell',
  name: 'Shell',
  active: false,
  worktree,
  ...overrides,
})
const member = (id: string, overrides: Partial<Member> = {}) => ({ id, name: id, state: 'active', activity: '', ...overrides }) as Member

describe('presenceWorktrees', () => {
  it('a plain shell is not an agent working; a CLI or a task tab is', () => {
    const list = [worktree('a'), worktree('b'), worktree('c')]
    const got = presenceWorktrees(list, [tab('a'), tab('b', { cli: 'claude' }), tab('c', { taskId: 'task-1' })])
    expect(got.map((w) => w.working)).toEqual([false, true, true])
  })

  it('carries name, branch and task, and leaves taskId out of a loose one', () => {
    const got = presenceWorktrees([worktree('a', { name: 'Login', branch: 'b1', taskId: 'task-1' }), worktree('z')], [])
    expect(got[0]).toEqual({ name: 'Login', branch: 'b1', taskId: 'task-1', working: false })
    expect(got[1]).not.toHaveProperty('taskId')
  })

  it('the primary counts only with tabs, and takes its task from them', () => {
    const main = worktree('m', { main: true, name: 'main', branch: 'task-1-x' })
    expect(presenceWorktrees([main], [])).toEqual([])
    expect(presenceWorktrees([main], [tab('m', { cli: 'claude', taskId: 'task-1' })])).toEqual([
      { name: 'main', branch: 'task-1-x', taskId: 'task-1', working: true },
    ])
  })
})

describe('worksOn', () => {
  const both = member('a', {
    worktrees: [
      { name: 'x', branch: 'x', taskId: 'task-1', working: true },
      { name: 'y', branch: 'y', taskId: 'task-2', working: true },
      { name: 'z', branch: 'z', taskId: 'task-3', working: false },
    ],
  })

  it('one person works on several tasks at once', () => {
    expect(worksOn(both, 'task-1')).toBe(true)
    expect(worksOn(both, 'task-2')).toBe(true)
    expect(worksOn(both, 'task-3')).toBe(false)
  })

  it('falls back to currentTaskId for a client with no worktrees', () => {
    expect(worksOn(member('a', { state: 'working', currentTaskId: 'task-1' }), 'task-1')).toBe(true)
    expect(worksOn(member('a', { state: 'active', currentTaskId: 'task-1' }), 'task-1')).toBe(false)
  })

  it('isWorking sees an agent in a loose worktree too', () => {
    expect(isWorking(member('a', { worktrees: [{ name: 'x', branch: 'x', working: true }] }))).toBe(true)
    expect(isWorking(member('a', { state: 'working' }))).toBe(true)
    expect(isWorking(member('a', { worktrees: [{ name: 'x', branch: 'x', working: false }] }))).toBe(false)
  })
})

describe('othersOnTask', () => {
  it('lists teammates with a worktree for the task, working or not, never me', () => {
    const mine = { name: 'x', branch: 'mine', taskId: 'task-1', working: true }
    const theirs = { name: 'y', branch: 'theirs', taskId: 'task-1', working: false }
    const got = othersOnTask([member('me', { worktrees: [mine] }), member('ana', { worktrees: [theirs] }), member('bo')], 'me', 'task-1')
    expect(got.map((o) => [o.member.id, o.branch])).toEqual([['ana', 'theirs']])
  })
})

describe('teamWorktrees', () => {
  it('gives each worktree a status and marks two people on one task', () => {
    const rows = teamWorktrees([
      member('a', {
        worktrees: [
          { name: 'x', branch: 'x', taskId: 'task-1', working: true },
          { name: 'loose', branch: 'l', working: false },
        ],
      }),
      member('b', {
        worktrees: [
          { name: 'y', branch: 'x', taskId: 'task-1', working: false },
          { name: 'z', branch: 'z', taskId: 'task-2', working: false },
        ],
      }),
    ])
    expect(rows.map((r) => [r.member.id, r.name, r.status, r.sameTask])).toEqual([
      ['a', 'x', 'working', true],
      ['a', 'loose', 'loose', false],
      ['b', 'y', 'idle', true],
      ['b', 'z', 'idle', false],
    ])
  })

  it('one person with two worktrees on a task is not "same task"', () => {
    const rows = teamWorktrees([
      member('a', {
        worktrees: [
          { name: 'x', branch: 'x', taskId: 'task-1', working: false },
          { name: 'y', branch: 'y', taskId: 'task-1', working: false },
        ],
      }),
    ])
    expect(rows.every((r) => !r.sameTask)).toBe(true)
  })

  it('a worktree with no name-worthy presence yields no rows', () => {
    expect(teamWorktrees([member('a')])).toEqual([])
  })
})

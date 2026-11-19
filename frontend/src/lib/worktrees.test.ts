import { describe, expect, it } from 'vitest'
import type { Worktree } from '../client/types'
import type { TerminalTab } from '../store/terminal'
import type { Member } from '../types'
import { branchFromName, freeBranch, isWorking, othersOnTask, presenceWorktrees, teamWorktrees, worksOn, worktreeDetail, worktreeDone } from './worktrees'
import type { Task } from '../types'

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
  named: false,
  project: '',
  openedAt: 0,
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

  it('waiting only when it has agent tabs, none working and one waiting', () => {
    const list = [worktree('all'), worktree('mixed'), worktree('plain'), worktree('idle')]
    const tabs = [
      tab('all', { id: 'a1', cli: 'claude' }),
      tab('all', { id: 'a2', cli: 'claude' }),
      tab('mixed', { id: 'm1', cli: 'claude' }),
      tab('mixed', { id: 'm2', cli: 'claude' }),
      tab('plain', { id: 'p1' }),
      tab('idle', { id: 'i1', cli: 'claude' }),
    ]
    const states = { a1: 'waiting', a2: 'waiting', m1: 'working', m2: 'waiting', p1: 'waiting' } as const
    const got = presenceWorktrees(list, tabs, states)
    expect(got.map((w) => w.waiting)).toEqual([true, false, false, false])
  })

  it('carries name, branch and task, and leaves taskId out of a loose one', () => {
    const got = presenceWorktrees([worktree('a', { name: 'Login', branch: 'b1', taskId: 'task-1' }), worktree('z')], [])
    expect(got[0]).toEqual({ name: 'Login', branch: 'b1', taskId: 'task-1', working: false, waiting: false })
    expect(got[1]).not.toHaveProperty('taskId')
  })

  it('the primary counts only with tabs, and takes its task from them', () => {
    const main = worktree('m', { main: true, name: 'main', branch: 'task-1-x' })
    expect(presenceWorktrees([main], [])).toEqual([])
    expect(presenceWorktrees([main], [tab('m', { cli: 'claude', taskId: 'task-1' })])).toEqual([
      { name: 'main', branch: 'task-1-x', taskId: 'task-1', working: true, waiting: false },
    ])
  })
})

describe('teamWorktrees status', () => {
  it('waiting when an agent runs and waits; working keeps its meaning', () => {
    const m = member('a', {
      worktrees: [
        { name: 'x', branch: 'x', taskId: 'task-1', working: true, waiting: true },
        { name: 'y', branch: 'y', taskId: 'task-2', working: true, waiting: false },
        { name: 'z', branch: 'z', working: true },
        { name: 'w', branch: 'w', working: false, waiting: true },
      ],
    })
    expect(teamWorktrees([m]).map((w) => w.status)).toEqual(['waiting', 'working', 'working', 'loose'])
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

describe('worktreeDone', () => {
  it('a completed task or a merged PR, nothing else', () => {
    expect(worktreeDone({ status: 'completed' } as Task, undefined)).toBe(true)
    expect(worktreeDone({ status: 'review' } as Task, 'merged')).toBe(true)
    expect(worktreeDone({ status: 'review' } as Task, 'open')).toBe(false)
    expect(worktreeDone(undefined, undefined)).toBe(false)
  })
})

describe('worktreeDetail', () => {
  it('shows the task and branch, or the short sha when detached', () => {
    expect(worktreeDetail({ branch: 'task-42', head: 'abcdef123' }, { seq: 42, title: 'Login' })).toBe('#42 Login · task-42')
    expect(worktreeDetail({ branch: 'b', head: 'abcdef123' })).toBe('b')
    expect(worktreeDetail({ branch: '', head: 'abcdef123' })).toBe('abcdef1')
  })
})

describe('worktreeDetail repeats nothing', () => {
  it('is empty when the name already says it', () => {
    expect(worktreeDetail({ branch: 'task-1', head: 'abcdef123' }, undefined, 'task-1')).toBe('')
    expect(worktreeDetail({ branch: 'task-1', head: 'abcdef123' }, undefined, 'Pagos')).toBe('task-1')
    expect(worktreeDetail({ branch: 'task-1', head: 'abcdef123' }, { seq: 1, title: 'T' }, 'task-1')).toBe('#1 T · task-1')
  })
})

describe('branchFromName', () => {
  it('makes a name git accepts', () => {
    expect(branchFromName('Probar Docker')).toBe('probar-docker')
    expect(branchFromName('Revisión #3')).toBe('revision-3')
    expect(branchFromName('feat/x')).toBe('feat/x')
    expect(branchFromName('..!!')).toBe('worktree')
  })
})

describe('freeBranch', () => {
  it('adds -2, -3… over what is taken, here or on origin', () => {
    expect(freeBranch('login', [])).toBe('login')
    expect(freeBranch('login', ['login'])).toBe('login-2')
    expect(freeBranch('login', ['login', 'origin/login-2'])).toBe('login-3')
  })
})

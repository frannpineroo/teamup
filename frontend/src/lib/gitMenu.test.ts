import { describe, expect, it } from 'vitest'
import type { GitSync } from '../client/types'
import { gitMenu, type GitMenuInput } from './gitMenu'

const sync = (s: Partial<GitSync> = {}): GitSync => ({ upstream: 'origin/feat', ahead: 0, behind: 0, detached: false, hasRemote: true, ...s })
const base: GitMenuInput = { picked: 0, message: '', sync: sync(), busy: null }
const reasons = (input: GitMenuInput) => Object.fromEntries(gitMenu(input).groups.flat().map((i) => [i.id, i.reason]))

describe('gitMenu', () => {
  it('suggests Commit when files are picked and there is a message', () => {
    expect(gitMenu({ ...base, picked: 2, message: 'fix' }).suggested).toMatchObject({ id: 'commit', label: 'Commit', reason: '' })
  })

  it('then Push, Publish, Pull and Fetch in that order', () => {
    expect(gitMenu({ ...base, sync: sync({ ahead: 2 }) }).suggested.id).toBe('push')
    expect(gitMenu({ ...base, sync: sync({ upstream: '' }) }).suggested.id).toBe('publish')
    expect(gitMenu({ ...base, sync: sync({ behind: 1 }) }).suggested.id).toBe('pull')
    expect(gitMenu(base).suggested.id).toBe('fetch')
  })

  it('says why an action is off', () => {
    expect(reasons(base)).toMatchObject({
      commit: 'Nothing to commit',
      'commit-push': 'Nothing to commit',
      push: 'Nothing to push',
      publish: 'Already published',
      pull: 'Up to date',
      fetch: '',
    })
    expect(reasons({ ...base, picked: 1 }).commit).toBe('Write a message')
    expect(reasons({ ...base, sync: sync({ upstream: '' }) })).toMatchObject({ push: 'No upstream', pull: 'No upstream', publish: '' })
    expect(reasons({ ...base, sync: sync({ hasRemote: false, upstream: '' }) })).toMatchObject({ push: 'No remote', publish: 'No remote', fetch: 'No remote' })
    expect(reasons({ ...base, sync: sync({ detached: true }) })).toMatchObject({ push: 'Switch to a branch first', pull: 'Switch to a branch first' })
    expect(Object.values(reasons({ ...base, picked: 1, message: 'x', busy: 'pull' }))).toEqual(Array(6).fill('Another git action is running'))
  })

  it('groups the menu and adds Open PR only when given', () => {
    const ids = (input: GitMenuInput) => gitMenu(input).groups.map((g) => g.map((i) => i.id))
    expect(ids(base)).toEqual([['commit', 'commit-push'], ['push', 'publish'], ['pull', 'fetch']])
    expect(ids({ ...base, openPr: { reason: 'Already has a PR' } })).toEqual([['commit', 'commit-push'], ['push', 'publish', 'open-pr'], ['pull', 'fetch']])
  })
})

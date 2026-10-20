import { afterEach, expect, it, vi } from 'vitest'
import { loadRecentTasks, noteRecentTask } from './recentTasks'

afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })
it('keeps five unique recent tasks per workspace, newest first', () => {
  for (let n = 0; n < 8; n++) noteRecentTask('a', `t${n}`)
  expect(noteRecentTask('a', 't5')).toEqual(['t5', 't7', 't6', 't4', 't3'])
  expect(loadRecentTasks('b')).toEqual([])
})
it('tolerates unavailable storage', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
  expect(loadRecentTasks('a')).toEqual([])
  expect(noteRecentTask('a', 't1')).toEqual([])
})

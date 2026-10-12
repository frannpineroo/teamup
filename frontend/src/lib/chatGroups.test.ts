import { describe, expect, it } from 'vitest'
import { startsGroup } from './chatGroups'

const m = (authorId: string, at: string) => ({ id: at, authorId, body: '', at })

describe('startsGroup', () => {
  it('starts with the first message, a new author or a 5 minute gap', () => {
    expect(startsGroup(undefined, m('a', '2026-10-12T10:00:00Z'))).toBe(true)
    expect(startsGroup(m('a', '2026-10-12T10:00:00Z'), m('a', '2026-10-12T10:04:59Z'))).toBe(false)
    expect(startsGroup(m('a', '2026-10-12T10:00:00Z'), m('a', '2026-10-12T10:05:00Z'))).toBe(true)
    expect(startsGroup(m('a', '2026-10-12T10:00:00Z'), m('b', '2026-10-12T10:00:10Z'))).toBe(true)
  })

  it('A, B, A within 5 minutes are three groups', () => {
    const msgs = [m('a', '2026-10-12T10:00:00Z'), m('b', '2026-10-12T10:00:10Z'), m('a', '2026-10-12T10:00:20Z')]
    expect(msgs.map((x, i) => startsGroup(msgs[i - 1], x))).toEqual([true, true, true])
  })
})

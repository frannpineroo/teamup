import { describe, expect, it } from 'vitest'
import { mentionQuery, mentionToken, mentionsUser, parseMentions } from './mentions'

describe('mentions', () => {
  it('builds and parses a token', () => {
    const body = `hey ${mentionToken('Ana López', 'user-1')}, look`
    expect(body).toBe('hey @[Ana López](user-1), look')
    expect(parseMentions(body)).toEqual([
      { kind: 'text', text: 'hey ' },
      { kind: 'mention', name: 'Ana López', userId: 'user-1' },
      { kind: 'text', text: ', look' },
    ])
  })

  it('strips brackets from names so the token stays parseable', () => {
    expect(mentionToken('A [x] (y)', 'user-1')).toBe('@[A x y](user-1)')
  })

  it('leaves malformed tokens as text', () => {
    expect(parseMentions('@[Ana](') ).toEqual([{ kind: 'text', text: '@[Ana](' }])
    expect(parseMentions('mail me @ home')).toEqual([{ kind: 'text', text: 'mail me @ home' }])
  })

  it('tells whether a body mentions a user', () => {
    expect(mentionsUser('@[Ana](user-1) hi', 'user-1')).toBe(true)
    expect(mentionsUser('@[Ana](user-10) hi', 'user-1')).toBe(false)
    expect(mentionsUser('user-1', 'user-1')).toBe(false)
  })

  it('finds the @query right before the caret', () => {
    expect(mentionQuery('hi @an', 6)).toEqual({ start: 3, query: 'an' })
    expect(mentionQuery('@', 1)).toEqual({ start: 0, query: '' })
    expect(mentionQuery('mail@an', 7)).toBeNull()
    expect(mentionQuery('hi @an there', 12)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { bridgeError } from './bridgeClient'
import { ApiError } from './types'

describe('bridgeError', () => {
  it('turns a Wails rejection with a {code, message} cause into an ApiError', () => {
    const err = bridgeError(Object.assign(new Error('x'), { cause: { code: 'not_a_repo', message: 'nope' } }))
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ code: 'not_a_repo', message: 'nope' })
  })

  it('accepts the cause as a JSON string', () => {
    const err = bridgeError(Object.assign(new Error('x'), { cause: '{"code":"clone_failed","message":"Repository not found."}' }))
    expect(err).toMatchObject({ code: 'clone_failed', message: 'Repository not found.' })
  })

  it('leaves anything else alone', () => {
    const original = new Error('plain')
    expect(bridgeError(original)).toBe(original)
  })
})

import { describe, expect, it, vi } from 'vitest'
import { mergedPrs } from './mergeDetect'

describe('mergedPrs', () => {
  it('keeps the ones whose head is in their base; a failing check is not merged', async () => {
    const isMerged = vi.fn(async (sha: string) => {
      if (sha === 'boom') throw new Error('git failed')
      return sha === 'in'
    })
    const got = await mergedPrs(
      [
        { id: 'a', headSha: 'in', base: 'main' },
        { id: 'b', headSha: 'out', base: 'main' },
        { id: 'c', headSha: 'boom', base: 'dev' },
      ],
      isMerged,
    )
    expect(got).toEqual(['a'])
    expect(isMerged).toHaveBeenCalledWith('boom', 'dev')
  })
})

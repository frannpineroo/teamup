import { describe, expect, it } from 'vitest'
import { buildOffsets, findRange } from './virtual'

describe('buildOffsets', () => {
  it('is the prefix sum of the sizes, one longer than the list', () => {
    expect(buildOffsets([10, 20, 5])).toEqual([0, 10, 30, 35])
    expect(buildOffsets([])).toEqual([0])
  })
})

describe('findRange', () => {
  // 100 rows of 10px: row i spans [10i, 10i + 10)
  const offsets = buildOffsets(Array.from({ length: 100 }, () => 10))

  it('covers exactly the rows that intersect the viewport, plus overscan', () => {
    expect(findRange(offsets, 0, 30, 0)).toEqual([0, 3])
    expect(findRange(offsets, 25, 55, 0)).toEqual([2, 6])
    expect(findRange(offsets, 25, 55, 2)).toEqual([0, 8])
  })

  it('clamps to the list and handles an empty one', () => {
    expect(findRange(offsets, 950, 2000, 3)).toEqual([92, 100])
    expect(findRange(offsets, 5000, 6000, 0)).toEqual([100, 100])
    expect(findRange(buildOffsets([]), 0, 100, 3)).toEqual([0, 0])
  })

  it('works with rows of different heights', () => {
    const uneven = buildOffsets([50, 10, 10, 200, 10])
    expect(findRange(uneven, 55, 75, 0)).toEqual([1, 4])
    expect(findRange(uneven, 100, 120, 0)).toEqual([3, 4])
  })
})

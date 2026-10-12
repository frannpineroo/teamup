import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { GitChange } from '../client/types'
import { useChangeSelection } from './changeSelection'

const ch = (...paths: string[]): GitChange[] => paths.map((path) => ({ path, kind: 'modified' }))

describe('useChangeSelection', () => {
  it('picks new files, keeps unchecks, drops files that left', () => {
    const { result, rerender } = renderHook(({ changes }) => useChangeSelection(changes), { initialProps: { changes: ch('a', 'b') } })
    expect(result.current.picked).toEqual(['a', 'b'])
    act(() => result.current.toggle('a'))
    expect(result.current.picked).toEqual(['b'])
    rerender({ changes: ch('a', 'b', 'c') })
    expect(result.current.picked).toEqual(['b', 'c'])
    rerender({ changes: ch('b', 'c') })
    rerender({ changes: ch('a', 'b', 'c') })
    expect(result.current.isPicked('a')).toBe(true)
    act(() => result.current.none())
    expect(result.current.picked).toEqual([])
    act(() => result.current.all())
    expect(result.current.picked).toEqual(['a', 'b', 'c'])
  })
})

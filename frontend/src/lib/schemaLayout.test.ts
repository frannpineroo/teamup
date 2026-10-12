import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DbTable } from '../client/types'
import { BOX_WIDTH, GAP_X, GAP_Y, boxHeight, layoutSchema, loadPositions, savePositions, schemaLayers } from './schemaLayout'

const tbl = (name: string, refs: string[] = [], cols = 1): DbTable => ({
  name,
  source: 'x.sql',
  columns: Array.from({ length: cols }, (_, i) => ({ name: `c${i}`, type: 'int', nullable: false, primaryKey: i === 0 })),
  foreignKeys: refs.map((r) => ({ columns: ['c0'], refTable: r, refColumns: ['c0'] })),
})

describe('schemaLayers', () => {
  it('referenced tables come first; the longest chain wins', () => {
    const l = schemaLayers([tbl('likes', ['posts', 'users']), tbl('posts', ['users']), tbl('users')])
    expect([l.get('users'), l.get('posts'), l.get('likes')]).toEqual([0, 1, 2])
  })

  it('self references and unknown tables do not count; cycles are cut', () => {
    const l = schemaLayers([tbl('a', ['a', 'ghost']), tbl('x', ['y']), tbl('y', ['x'])])
    expect(l.get('a')).toBe(0)
    expect([l.get('x'), l.get('y')]).toEqual([1, 0])
  })
})

describe('layoutSchema', () => {
  it('stacks each layer by name, left to right by layer', () => {
    const tables = [tbl('b'), tbl('a', [], 3), tbl('c', ['a'])]
    const p = layoutSchema(tables, {})
    expect(p.a).toEqual({ x: 0, y: 0 })
    expect(p.b).toEqual({ x: 0, y: boxHeight(tables[1]) + GAP_Y })
    expect(p.c).toEqual({ x: BOX_WIDTH + GAP_X, y: 0 })
  })

  it('keeps saved positions and puts a new table under its layer', () => {
    const tables = [tbl('a'), tbl('b'), tbl('n')]
    const p = layoutSchema(tables, { a: { x: 500, y: 300 }, b: { x: 0, y: 0 } })
    expect(p.a).toEqual({ x: 500, y: 300 })
    expect(p.b).toEqual({ x: 0, y: 0 })
    expect(p.n).toEqual({ x: 0, y: 300 + boxHeight(tables[0]) + GAP_Y })
  })
})

describe('positions storage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('saves per project and drops tables that no longer exist', () => {
    savePositions('ws-1', { a: { x: 1, y: 2 }, gone: { x: 3, y: 4 } }, [tbl('A')])
    expect(loadPositions('ws-1')).toEqual({ a: { x: 1, y: 2 } })
    expect(loadPositions('ws-2')).toEqual({})
  })

  it('ignores bad data and a blocked storage', () => {
    localStorage.setItem('teamup.schemaLayout.ws-1', '{"a":{"x":"no"},"b":[1]')
    expect(loadPositions('ws-1')).toEqual({})
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(loadPositions('ws-1')).toEqual({})
  })
})

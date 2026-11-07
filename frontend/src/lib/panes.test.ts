import { expect, it } from 'vitest'
import { paneDividers, paneRects, removePane, setSplitRatio, splitPane, type PaneNode } from './panes'

const first: PaneNode = { kind: 'pane', id: 'a' }

it('splits a leaf side by side without changing the original tree', () => {
  const root = splitPane(first, 'a', 'row', 'b', 'ab')
  expect(paneRects(root)).toEqual([
    { id: 'a', x: 0, y: 0, w: 0.5, h: 1 },
    { id: 'b', x: 0.5, y: 0, w: 0.5, h: 1 },
  ])
  expect(first).toEqual({ kind: 'pane', id: 'a' })
})

it('a nested column fills the right half and removing its first pane expands its sibling', () => {
  const root = splitPane(splitPane(first, 'a', 'row', 'b', 'ab'), 'b', 'column', 'c', 'bc')
  const rects = paneRects(root)
  expect(rects).toEqual([
    { id: 'a', x: 0, y: 0, w: 0.5, h: 1 },
    { id: 'b', x: 0.5, y: 0, w: 0.5, h: 0.5 },
    { id: 'c', x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
  ])
  expect(rects.reduce((area, r) => area + r.w * r.h, 0)).toBe(1)
  expect(paneRects(removePane(root, 'b')!)).toEqual([
    { id: 'a', x: 0, y: 0, w: 0.5, h: 1 },
    { id: 'c', x: 0.5, y: 0, w: 0.5, h: 1 },
  ])
  expect(paneDividers(root)).toEqual([
    { id: 'ab', dir: 'row', x: 0, y: 0, w: 1, h: 1, ratio: 0.5 },
    { id: 'bc', dir: 'column', x: 0.5, y: 0, w: 0.5, h: 1, ratio: 0.5 },
  ])
})

it('clamps split ratios and leaves unknown nodes unchanged', () => {
  const root = splitPane(first, 'a', 'row', 'b', 'ab')
  expect(paneRects(setSplitRatio(root, 'ab', -1))[0].w).toBe(0.15)
  expect(paneRects(setSplitRatio(root, 'ab', 2))[0].w).toBe(0.85)
  expect(paneRects(setSplitRatio(root, 'ab', 0.3))[0].w).toBe(0.3)
  expect(splitPane(root, 'missing', 'row', 'c', 'ac')).toEqual(root)
  expect(removePane(root, 'missing')).toEqual(root)
  expect(setSplitRatio(root, 'missing', 0.3)).toEqual(root)
})

it('removing the last leaf returns null', () => {
  expect(removePane(first, 'a')).toBeNull()
})

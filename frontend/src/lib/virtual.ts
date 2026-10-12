/**
 * Windowing for long lists: render only the rows that intersect the viewport.
 *
 * The list sits inside a scroll container marked `data-scroll-root` (`.main`, `.right-body`,
 * `.file-view`, conversations). Rows may have different heights: each is measured once it
 * is rendered and the estimate is used until then. Sizes are keyed by `getKey`, not by
 * index, so a row that moves (a new chat message, a filtered list) keeps its measurement.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'

/** Prefix sums of `sizes`: `offsets[i]` is where row `i` starts, `offsets[n]` the total. */
export function buildOffsets(sizes: number[]): number[] {
  const offsets = [0]
  for (let i = 0; i < sizes.length; i++) offsets.push(offsets[i] + sizes[i])
  return offsets
}

/** Half-open `[from, to)` of the rows that intersect `[top, bottom)`, widened by `overscan`. */
export function findRange(offsets: number[], top: number, bottom: number, overscan: number): [number, number] {
  const count = offsets.length - 1
  if (count <= 0) return [0, 0]
  // First row whose end is past `top`.
  let lo = 0
  let hi = count
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (offsets[mid + 1] > top) hi = mid
    else lo = mid + 1
  }
  const first = lo
  // First row that starts at or after `bottom`.
  lo = first
  hi = count
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (offsets[mid] >= bottom) hi = mid
    else lo = mid + 1
  }
  return [Math.max(0, first - overscan), Math.min(count, lo + overscan)]
}

export type VirtualItem = { index: number; key: string; start: number }

type Options = {
  count: number
  estimateSize: (index: number) => number
  getKey: (index: number) => string
  overscan?: number
}

export function useVirtualList({ count, estimateSize, getKey, overscan = 6 }: Options) {
  const listRef = useRef<HTMLDivElement | null>(null)
  const measured = useRef(new Map<string, number>())
  const [version, bump] = useReducer((n: number) => n + 1, 0)
  const [view, setView] = useState({ top: 0, height: typeof window === 'undefined' ? 800 : window.innerHeight })

  const offsets = useMemo(() => {
    const sizes: number[] = []
    for (let i = 0; i < count; i++) sizes.push(measured.current.get(getKey(i)) ?? estimateSize(i))
    return buildOffsets(sizes)
    // `version` re-reads the measurements; estimateSize/getKey are expected to be stable per data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, estimateSize, getKey, version])

  const root = useCallback(() => listRef.current?.closest<HTMLElement>('[data-scroll-root]') ?? null, [])

  const listOffset = useCallback(() => {
    const list = listRef.current
    const scroller = root()
    if (!list || !scroller) return 0
    return list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  }, [root])

  const sync = useCallback(() => {
    const scroller = root()
    if (!scroller) return
    const next = {
      top: scroller.scrollTop - listOffset(),
      height: scroller.clientHeight || window.innerHeight,
    }
    setView((prev) => (prev.top === next.top && prev.height === next.height ? prev : next))
  }, [root, listOffset])

  useLayoutEffect(() => {
    const scroller = root()
    if (!scroller) return
    sync()
    scroller.addEventListener('scroll', sync, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync)
    observer?.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', sync)
      observer?.disconnect()
    }
  }, [root, sync])

  // The list can move inside the scroller (a header above it grows), so re-sync after each render.
  useEffect(sync)

  const [from, to] = findRange(offsets, view.top, view.top + view.height, overscan)
  const items: VirtualItem[] = []
  for (let i = from; i < to; i++) items.push({ index: i, key: getKey(i), start: offsets[i] })

  const record = useCallback((key: string, el: HTMLElement) => {
    const height = el.getBoundingClientRect().height
    if (height > 0 && Math.abs((measured.current.get(key) ?? 0) - height) > 0.5) {
      measured.current.set(key, height)
      bump()
    }
  }, [])

  // A row can grow after it renders (an edit form opens, an image loads): watch, don't just read once.
  const rows = useRef(new Map<string, HTMLElement>())
  const rowObserver = useRef<ResizeObserver | null>(null)
  const observer = () => {
    if (!rowObserver.current && typeof ResizeObserver !== 'undefined') {
      rowObserver.current = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const key = (entry.target as HTMLElement).dataset.vkey
          if (key) record(key, entry.target as HTMLElement)
        }
      })
    }
    return rowObserver.current
  }
  useEffect(() => () => rowObserver.current?.disconnect(), [])

  /** Ref callback for a rendered row: records its real height now and whenever it changes. */
  const measure = useCallback(
    (key: string) => (el: HTMLElement | null) => {
      const prev = rows.current.get(key)
      if (!el) {
        if (prev) rowObserver.current?.unobserve(prev)
        rows.current.delete(key)
        return
      }
      if (prev === el) return
      if (prev) rowObserver.current?.unobserve(prev)
      el.dataset.vkey = key
      rows.current.set(key, el)
      observer()?.observe(el)
      record(key, el)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [record],
  )

  /** Scroll the minimum needed to bring row `index` into view. */
  const scrollToIndex = useCallback(
    (index: number) => {
      const scroller = root()
      if (!scroller || index < 0 || index >= count) return
      const base = listOffset()
      const start = base + offsets[index]
      const end = base + offsets[index + 1]
      if (start < scroller.scrollTop) scroller.scrollTop = start
      else if (end > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = end - scroller.clientHeight
    },
    [root, listOffset, offsets, count],
  )

  return { listRef, items, totalSize: offsets[count], measure, scrollToIndex }
}

import type { ReactNode } from 'react'
import { useVirtualList } from '../../lib/virtual'

/** A vertically scrolling list that keeps only the rows near the viewport in the DOM. Rows
 * may have different heights; they are measured after they render. It must sit inside an
 * ancestor marked `data-scroll-root`. */
export function VirtualList({
  count,
  getKey,
  estimateSize,
  renderRow,
  overscan,
  className,
}: {
  count: number
  getKey: (index: number) => string
  estimateSize: (index: number) => number
  renderRow: (index: number) => ReactNode
  overscan?: number
  className?: string
}) {
  const { listRef, items, totalSize, measure } = useVirtualList({ count, getKey, estimateSize, overscan })
  return (
    <div ref={listRef} className={`vlist${className ? ` ${className}` : ''}`} style={{ height: totalSize }}>
      {items.map(({ index, key, start }) => (
        <div key={key} className="vrow" data-first={index === 0 || undefined} style={{ top: start }} ref={measure(key)}>
          {renderRow(index)}
        </div>
      ))}
    </div>
  )
}

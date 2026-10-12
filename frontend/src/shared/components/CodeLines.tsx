import { useCallback, useMemo } from 'react'
import { highlightLine } from '../../lib/highlight'
import { useVirtualList } from '../../lib/virtual'

/** Height of one code line in px; must match `.code-line` in index.css. */
export const CODE_LINE = 19

/** Read-only code with line numbers. Only the lines near the viewport are in the DOM and
 * only those are highlighted, so a file of tens of thousands of lines costs the same as a
 * short one. */
export function CodeLines({ path, content }: { path: string; content: string }) {
  const lines = useMemo(() => content.split('\n'), [content])
  const estimateSize = useCallback(() => CODE_LINE, [])
  const getKey = useCallback((i: number) => `${path}:${i}`, [path])
  const { listRef, items, totalSize } = useVirtualList({ count: lines.length, estimateSize, getKey, overscan: 20 })

  return (
    <pre className="code code-virtual">
      <div ref={listRef} className="code-list" style={{ height: totalSize }}>
        {items.map(({ index, key, start }) => (
          <div className="code-line" key={key} style={{ top: start }}>
            <span className="gutter">{index + 1}</span>
            <span className="code-src">{highlightLine(lines[index])}</span>
          </div>
        ))}
      </div>
    </pre>
  )
}

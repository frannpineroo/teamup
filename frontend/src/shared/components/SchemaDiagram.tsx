import { useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react'
import type { DbTable } from '../../client/types'
import { schemaKey, type SchemaDiff } from '../../lib/schemaDiff'
import { BOX_WIDTH, HEADER_H, ROW_H, boxHeight, type Point } from '../../lib/schemaLayout'

export type Viewport = { x: number; y: number; scale: number }
export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 2
const FIT_PADDING = 40
const MAX_NAME = 26

export const clampZoom = (s: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s))

/** Zooms by factor keeping the point under (px, py) in place. */
export function zoomAt(v: Viewport, px: number, py: number, factor: number): Viewport {
  const scale = clampZoom(v.scale * factor)
  const k = scale / v.scale
  return { scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k }
}

/** A viewport that shows every table inside width × height, never zoomed past 1. */
export function fitViewport(tables: DbTable[], positions: Record<string, Point>, width: number, height: number): Viewport {
  if (tables.length === 0 || width <= 0 || height <= 0) return { x: 0, y: 0, scale: 1 }
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const t of tables) {
    const p = positions[schemaKey(t.name)]
    if (!p) continue
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x + BOX_WIDTH)
    maxY = Math.max(maxY, p.y + boxHeight(t))
  }
  const w = maxX - minX + FIT_PADDING * 2
  const h = maxY - minY + FIT_PADDING * 2
  const scale = clampZoom(Math.min(1, width / w, height / h))
  return { scale, x: (width - (maxX - minX) * scale) / 2 - minX * scale, y: (height - (maxY - minY) * scale) / 2 - minY * scale }
}

const clip = (s: string) => (s.length > MAX_NAME ? `${s.slice(0, MAX_NAME - 1)}…` : s)

type Drag =
  | { kind: 'pan'; startX: number; startY: number; from: Viewport; moved: boolean }
  | { kind: 'table'; key: string; startX: number; startY: number; from: Point }

/** The entity-relationship diagram: a box per table, a curve per foreign key. Pans by
 * dragging the background, zooms with ⌘/Ctrl + wheel, moves a table by its header. */
export function SchemaDiagram({
  tables,
  diff,
  positions,
  viewport,
  selected,
  onViewport,
  onSelect,
  onMove,
}: {
  tables: DbTable[]
  diff: SchemaDiff
  positions: Record<string, Point>
  viewport: Viewport
  selected: string | null
  onViewport(v: Viewport): void
  onSelect(key: string | null): void
  onMove(key: string, p: Point): void
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const [moving, setMoving] = useState<{ key: string; p: Point } | null>(null)
  const pos = (k: string) => (moving?.key === k ? moving.p : positions[k])
  const byKey = new Map(tables.map((t) => [schemaKey(t.name), t]))

  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current?.getBoundingClientRect()
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) }
  }

  const onWheel = (e: WheelEvent<SVGSVGElement>) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const p = local(e)
    onViewport(zoomAt(viewport, p.x, p.y, e.deltaY < 0 ? 1.1 : 1 / 1.1))
  }

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    const header = (e.target as Element).closest('[data-header]')
    if (header) {
      const key = header.getAttribute('data-header')!
      drag.current = { kind: 'table', key, startX: e.clientX, startY: e.clientY, from: positions[key] }
    } else if (!(e.target as Element).closest('[data-table]')) {
      drag.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, from: viewport, moved: false }
    } else {
      return
    }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (d.kind === 'pan') {
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true
      onViewport({ ...d.from, x: d.from.x + dx, y: d.from.y + dy })
    } else {
      setMoving({ key: d.key, p: { x: d.from.x + dx / viewport.scale, y: d.from.y + dy / viewport.scale } })
    }
  }

  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.kind === 'pan' && !d.moved) onSelect(null)
    if (d.kind === 'table' && moving) {
      onMove(moving.key, moving.p)
      setMoving(null)
    }
  }

  const edges: { id: string; d: string; on: boolean }[] = []
  for (const t of tables) {
    const k = schemaKey(t.name)
    const from = pos(k)
    if (!from) continue
    t.foreignKeys.forEach((fk, i) => {
      const rk = schemaKey(fk.refTable)
      const target = byKey.get(rk)
      const to = pos(rk)
      if (!target || !to) return
      const row = Math.max(0, t.columns.findIndex((c) => schemaKey(c.name) === schemaKey(fk.columns[0] ?? '')))
      const sy = from.y + HEADER_H + row * ROW_H + ROW_H / 2
      const ty = to.y + HEADER_H / 2
      let d: string
      if (rk === k) {
        const x = from.x + BOX_WIDTH
        d = `M ${x} ${sy} C ${x + 48} ${sy}, ${x + 48} ${ty}, ${x} ${ty}`
      } else if (to.x + BOX_WIDTH / 2 < from.x + BOX_WIDTH / 2) {
        const sx = from.x
        const tx = to.x + BOX_WIDTH
        d = `M ${sx} ${sy} C ${sx - 60} ${sy}, ${tx + 60} ${ty}, ${tx} ${ty}`
      } else {
        const sx = from.x + BOX_WIDTH
        const tx = to.x
        d = `M ${sx} ${sy} C ${sx + 60} ${sy}, ${tx - 60} ${ty}, ${tx} ${ty}`
      }
      edges.push({ id: `${k}:${i}`, d, on: selected !== null && (selected === k || selected === rk) })
    })
  }

  return (
    <svg
      ref={svgRef}
      className={selected ? 'schema-svg has-selection' : 'schema-svg'}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <g transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.scale})`}>
        {edges.map((e) => (
          <path key={e.id} className={e.on ? 'schema-edge on' : 'schema-edge'} d={e.d} />
        ))}
        {tables.map((t) => {
          const k = schemaKey(t.name)
          const p = pos(k)
          if (!p) return null
          const mark = diff.tables.get(k) ?? 'same'
          const fkCols = new Set(t.foreignKeys.flatMap((f) => f.columns.map(schemaKey)))
          const cls = ['schema-table', mark, selected === k ? 'on' : ''].filter(Boolean).join(' ')
          return (
            <g key={k} className={cls} transform={`translate(${p.x} ${p.y})`} data-table={k} role="button" aria-label={t.name} onClick={() => onSelect(k)}>
              <rect className="schema-box" width={BOX_WIDTH} height={boxHeight(t)} rx={6} />
              <g data-header={k} className="schema-head">
                <rect width={BOX_WIDTH} height={HEADER_H} rx={6} />
                <text x={10} y={HEADER_H / 2 + 4}>
                  {clip(t.name)}
                </text>
              </g>
              {t.columns.map((c, i) => {
                const y = HEADER_H + i * ROW_H
                const cm = diff.columns.get(`${k}.${schemaKey(c.name)}`) ?? 'same'
                const keyMark = [c.primaryKey ? 'PK' : '', fkCols.has(schemaKey(c.name)) ? 'FK' : ''].filter(Boolean).join(' ')
                return (
                  <g key={c.name} className={`schema-col ${cm}`} transform={`translate(0 ${y})`}>
                    <text x={10} y={ROW_H / 2 + 4}>
                      {clip(c.name)}
                    </text>
                    <text x={BOX_WIDTH - 40} y={ROW_H / 2 + 4} textAnchor="end" className="schema-type">
                      {c.type}
                      {c.nullable ? '?' : ''}
                    </text>
                    <text x={BOX_WIDTH - 8} y={ROW_H / 2 + 4} textAnchor="end" className="schema-key">
                      {keyMark}
                    </text>
                  </g>
                )
              })}
            </g>
          )
        })}
      </g>
    </svg>
  )
}

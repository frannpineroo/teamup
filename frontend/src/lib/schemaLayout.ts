import type { DbTable } from '../client/types'
import { schemaKey } from './schemaDiff'

export type Point = { x: number; y: number }

export const BOX_WIDTH = 240
export const HEADER_H = 32
export const ROW_H = 24
export const GAP_X = 120
export const GAP_Y = 40

export const boxHeight = (t: DbTable) => HEADER_H + Math.max(1, t.columns.length) * ROW_H

/** Layer of each table: the longest chain of foreign keys leaving it (0 when it points at
 * nothing it knows). A key that would close a cycle is skipped. */
export function schemaLayers(tables: DbTable[]): Map<string, number> {
  const names = new Set(tables.map((t) => schemaKey(t.name)))
  const out = new Map(
    tables.map((t) => {
      const self = schemaKey(t.name)
      const refs = [...new Set(t.foreignKeys.map((f) => schemaKey(f.refTable)))].filter((r) => r !== self && names.has(r)).sort()
      return [self, refs]
    }),
  )
  const memo = new Map<string, number>()
  const visiting = new Set<string>()
  const visit = (n: string): number => {
    const known = memo.get(n)
    if (known !== undefined) return known
    visiting.add(n)
    let layer = 0
    for (const r of out.get(n) ?? []) {
      if (visiting.has(r)) continue
      layer = Math.max(layer, visit(r) + 1)
    }
    visiting.delete(n)
    memo.set(n, layer)
    return layer
  }
  for (const n of [...out.keys()].sort()) visit(n)
  return memo
}

/** Where each table goes, keyed by schemaKey: its saved spot, or the bottom of its layer. */
export function layoutSchema(tables: DbTable[], saved: Record<string, Point>): Record<string, Point> {
  const layers = schemaLayers(tables)
  const sorted = [...tables].sort((a, b) => (schemaKey(a.name) < schemaKey(b.name) ? -1 : 1))
  const pos: Record<string, Point> = {}
  const bottom = new Map<number, number>()
  for (const t of sorted) {
    const k = schemaKey(t.name)
    const p = saved[k]
    if (!p) continue
    pos[k] = p
    const l = layers.get(k) ?? 0
    bottom.set(l, Math.max(bottom.get(l) ?? 0, p.y + boxHeight(t) + GAP_Y))
  }
  for (const t of sorted) {
    const k = schemaKey(t.name)
    if (pos[k]) continue
    const l = layers.get(k) ?? 0
    const y = bottom.get(l) ?? 0
    pos[k] = { x: l * (BOX_WIDTH + GAP_X), y }
    bottom.set(l, y + boxHeight(t) + GAP_Y)
  }
  return pos
}

const storageKey = (workspaceId: string) => `teamup.schemaLayout.${workspaceId}`
const isPoint = (v: unknown): v is Point =>
  typeof v === 'object' && v !== null && Number.isFinite((v as Point).x) && Number.isFinite((v as Point).y)

/** Positions the user dragged tables to, on this device. Bad or blocked storage is empty. */
export function loadPositions(workspaceId: string): Record<string, Point> {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(workspaceId)) ?? '{}') as unknown
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => isPoint(v))) as Record<string, Point>
  } catch {
    return {}
  }
}

export function savePositions(workspaceId: string, positions: Record<string, Point>, tables: DbTable[]): void {
  const keep = new Set(tables.map((t) => schemaKey(t.name)))
  const kept = Object.fromEntries(Object.entries(positions).filter(([k]) => keep.has(k)))
  try {
    localStorage.setItem(storageKey(workspaceId), JSON.stringify(kept))
  } catch {
    // Not persisted; the layout still holds for this session.
  }
}

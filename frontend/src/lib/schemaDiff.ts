import type { DbForeignKey, DbSchema } from '../client/types'

export type Mark = 'added' | 'changed' | 'same'
/** Keys: schemaKey(table) and `${schemaKey(table)}.${schemaKey(column)}`. */
export type SchemaDiff = { tables: Map<string, Mark>; columns: Map<string, Mark>; removed: string[] }

/** Tables and columns match case-insensitively. */
export const schemaKey = (name: string) => name.toLowerCase()

const fkSignature = (fk: DbForeignKey) =>
  `${fk.columns.map(schemaKey).join(',')}>${schemaKey(fk.refTable)}(${fk.refColumns.map(schemaKey).join(',')})`

/** What changed on disk against HEAD; without HEAD everything is new. */
export function diffSchema(current: DbSchema, head: DbSchema | null): SchemaDiff {
  const before = new Map((head?.tables ?? []).map((t) => [schemaKey(t.name), t]))
  const tables = new Map<string, Mark>()
  const columns = new Map<string, Mark>()
  for (const t of current.tables) {
    const tk = schemaKey(t.name)
    const old = before.get(tk)
    const oldCols = new Map((old?.columns ?? []).map((c) => [schemaKey(c.name), c]))
    let changed = false
    for (const c of t.columns) {
      const o = oldCols.get(schemaKey(c.name))
      const mark: Mark = !old || !o ? 'added' : o.type !== c.type || o.nullable !== c.nullable || o.primaryKey !== c.primaryKey ? 'changed' : 'same'
      columns.set(`${tk}.${schemaKey(c.name)}`, mark)
      if (mark !== 'same') changed = true
    }
    if (old) {
      if (old.columns.some((o) => !t.columns.some((c) => schemaKey(c.name) === schemaKey(o.name)))) changed = true
      const a = old.foreignKeys.map(fkSignature).sort().join('|')
      const b = t.foreignKeys.map(fkSignature).sort().join('|')
      if (a !== b) changed = true
    }
    tables.set(tk, !old ? 'added' : changed ? 'changed' : 'same')
  }
  const now = new Set(current.tables.map((t) => schemaKey(t.name)))
  const removed = (head?.tables ?? []).filter((t) => !now.has(schemaKey(t.name))).map((t) => t.name)
  return { tables, columns, removed }
}

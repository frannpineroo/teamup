import { describe, expect, it } from 'vitest'
import type { DbSchema, DbTable } from '../client/types'
import { diffSchema } from './schemaDiff'

const col = (name: string, type = 'int', o: Partial<{ nullable: boolean; primaryKey: boolean }> = {}) => ({ name, type, nullable: false, primaryKey: false, ...o })
const tbl = (name: string, columns = [col('id')], foreignKeys: DbTable['foreignKeys'] = []): DbTable => ({ name, source: 'x.sql', columns, foreignKeys })
const schema = (...tables: DbTable[]): DbSchema => ({ tables, warnings: [] })

describe('diffSchema', () => {
  it('marks everything added without head', () => {
    const d = diffSchema(schema(tbl('a')), null)
    expect(d.tables.get('a')).toBe('added')
    expect(d.columns.get('a.id')).toBe('added')
    expect(d.removed).toEqual([])
  })

  it('new table, same table, removed table, case-insensitive', () => {
    const d = diffSchema(schema(tbl('Users'), tbl('posts')), schema(tbl('users'), tbl('gone')))
    expect(d.tables.get('users')).toBe('same')
    expect(d.tables.get('posts')).toBe('added')
    expect(d.removed).toEqual(['gone'])
  })

  it('a new column, a changed type, nullability or pk change the table', () => {
    const head = schema(tbl('a', [col('id'), col('x'), col('y'), col('z')]))
    const now = schema(tbl('a', [col('id'), col('x', 'bigint'), col('y', 'int', { nullable: true }), col('z', 'int', { primaryKey: true }), col('w')]))
    const d = diffSchema(now, head)
    expect(d.tables.get('a')).toBe('changed')
    expect(['id', 'x', 'y', 'z', 'w'].map((c) => d.columns.get(`a.${c}`))).toEqual(['same', 'changed', 'changed', 'changed', 'added'])
  })

  it('a dropped column or a different foreign key change the table', () => {
    expect(diffSchema(schema(tbl('a', [col('id')])), schema(tbl('a', [col('id'), col('old')]))).tables.get('a')).toBe('changed')
    const fk = [{ columns: ['id'], refTable: 'b', refColumns: ['id'] }]
    expect(diffSchema(schema(tbl('a', [col('id')], fk)), schema(tbl('a', [col('id')]))).tables.get('a')).toBe('changed')
  })
})

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { DbTable } from '../../client/types'
import { diffSchema } from '../../lib/schemaDiff'
import { layoutSchema } from '../../lib/schemaLayout'
import { SchemaDiagram, clampZoom, fitViewport, zoomAt } from './SchemaDiagram'

const users: DbTable = { name: 'users', source: 'a.sql', columns: [{ name: 'id', type: 'int', nullable: false, primaryKey: true }], foreignKeys: [] }
const posts: DbTable = {
  name: 'posts',
  source: 'a.sql',
  columns: [
    { name: 'id', type: 'int', nullable: false, primaryKey: true },
    { name: 'user_id', type: 'int', nullable: true, primaryKey: false },
  ],
  foreignKeys: [{ columns: ['user_id'], refTable: 'users', refColumns: ['id'] }, { columns: ['id'], refTable: 'ghost', refColumns: ['id'] }],
}

function draw(selected: string | null = null) {
  const tables = [posts, users]
  const props = {
    tables,
    diff: diffSchema({ tables, warnings: [] }, { tables: [users], warnings: [] }),
    positions: layoutSchema(tables, {}),
    viewport: { x: 0, y: 0, scale: 1 },
    selected,
    onViewport: vi.fn(),
    onSelect: vi.fn(),
    onMove: vi.fn(),
  }
  render(<SchemaDiagram {...props} />)
  return props
}

describe('SchemaDiagram', () => {
  it('draws a box per table with its columns, types and key marks', () => {
    draw()
    const box = screen.getByRole('button', { name: 'posts' })
    expect(box.textContent).toContain('user_id')
    expect(box.textContent).toContain('int?')
    expect(box.textContent).toContain('PK')
    expect(box.textContent).toContain('FK')
  })

  it('marks a new table and its columns; known tables stay plain', () => {
    draw()
    expect(screen.getByRole('button', { name: 'posts' }).getAttribute('class')).toContain('added')
    expect(screen.getByRole('button', { name: 'users' }).getAttribute('class')).not.toContain('added')
  })

  it('draws one line per foreign key to a known table', () => {
    draw()
    expect(document.querySelectorAll('path.schema-edge')).toHaveLength(1)
  })

  it('clicking a table selects it; the selected one and its lines are highlighted', () => {
    const props = draw('users')
    fireEvent.click(screen.getByRole('button', { name: 'posts' }))
    expect(props.onSelect).toHaveBeenCalledWith('posts')
    expect(screen.getByRole('button', { name: 'users' }).getAttribute('class')).toContain('on')
    expect(document.querySelector('path.schema-edge')!.getAttribute('class')).toContain('on')
  })
})

describe('viewport math', () => {
  it('clamps zoom and zooms toward the pointer', () => {
    expect(clampZoom(5)).toBe(2)
    expect(clampZoom(0.1)).toBe(0.25)
    expect(zoomAt({ x: 0, y: 0, scale: 1 }, 100, 100, 2)).toEqual({ x: -100, y: -100, scale: 2 })
  })

  it('fit frames every table inside the area', () => {
    const tables = [posts, users]
    const v = fitViewport(tables, layoutSchema(tables, {}), 1000, 600)
    expect(v.scale).toBeGreaterThan(0.25)
    expect(v.scale).toBeLessThanOrEqual(1)
    expect(fitViewport(tables, layoutSchema(tables, {}), 0, 0)).toEqual({ x: 0, y: 0, scale: 1 })
  })
})

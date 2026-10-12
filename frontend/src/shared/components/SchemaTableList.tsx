import { useMemo } from 'react'
import { diffSchema, schemaKey } from '../../lib/schemaDiff'
import { schema, useSchema } from '../../store/schema'
import { useDomain } from '../../store/workspace'
import { SideSection } from './SideSection'

const MARK = { added: 'A', changed: 'M' } as const
const KIND = { added: 'added', changed: 'modified' } as const

/** Database sidebar: the tables, filterable; a row selects and centers one. */
export function SchemaTableList() {
  const { workspace } = useDomain()
  // The store outlives the view: it may still hold another project's read.
  const data = useSchema((s) => (s.workspaceId === workspace.id ? s.data : null))
  const filter = useSchema((s) => s.filter)
  const selected = useSchema((s) => s.selected)
  const diff = useMemo(() => (data ? diffSchema(data.current, data.head) : null), [data])
  const all = data?.current.tables ?? []
  const shown = all.filter((t) => t.name.toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <SideSection id="database-tables" title={`Tables · ${all.length}`}>
      <input className="side-filter" aria-label="Filter tables" placeholder="Filter tables" value={filter} onChange={(e) => schema.setFilter(e.target.value)} />
      {shown.map((t) => {
        const k = schemaKey(t.name)
        const mark = diff?.tables.get(k) ?? 'same'
        return (
          <div key={k} className={selected === k ? 'side-row on' : 'side-row'}>
            <button type="button" className="side-row-main" onClick={() => schema.select(k, true)}>
              <b>{t.name}</b>
              <span className="side-row-meta mute">{t.columns.length}</span>
              {mark !== 'same' && <span className={`git-mark ${KIND[mark]}`}>{MARK[mark]}</span>}
            </button>
          </div>
        )
      })}
    </SideSection>
  )
}

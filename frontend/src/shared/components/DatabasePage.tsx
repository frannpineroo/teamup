import { useEffect, useMemo, useRef, useState } from 'react'
import { diffSchema } from '../../lib/schemaDiff'
import { BOX_WIDTH, boxHeight, layoutSchema, loadPositions, savePositions, type Point } from '../../lib/schemaLayout'
import { schema, useSchema, useSchemaSync } from '../../store/schema'
import { useDomain } from '../../store/workspace'
import { LinkRepo } from './LinkRepo'
import { SchemaBar } from './SchemaBar'
import { SchemaDiagram, fitViewport, zoomAt, type Viewport } from './SchemaDiagram'
import { Button } from './Button'

/** The Database view: reads the schema while open and draws it, or says why it cannot. */
export function DatabasePage() {
  const { workspace, gitFolder, gitChanges, reloadGit, openFile } = useDomain()
  const linked = gitFolder.status === 'ready' && gitFolder.folder.state === 'linked'
  useSchemaSync(workspace.id, linked, gitChanges)
  // The store outlives the view: ignore a read that belongs to another project.
  const status = useSchema((s) => (s.workspaceId === workspace.id ? s.status : 'idle'))
  const data = useSchema((s) => (s.workspaceId === workspace.id ? s.data : null))
  const selected = useSchema((s) => (s.workspaceId === workspace.id ? s.selected : null))
  const centerSeq = useSchema((s) => s.centerSeq)
  const tables = useMemo(() => data?.current.tables ?? [], [data])
  const diff = useMemo(() => (data ? diffSchema(data.current, data.head) : null), [data])
  const [saved, setSaved] = useState(() => loadPositions(workspace.id))
  useEffect(() => setSaved(loadPositions(workspace.id)), [workspace.id])
  const positions = useMemo(() => layoutSchema(tables, saved), [tables, saved])
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 })
  const areaRef = useRef<HTMLDivElement>(null)
  const size = () => ({ w: areaRef.current?.clientWidth ?? 0, h: areaRef.current?.clientHeight ?? 0 })
  const fit = () => {
    const { w, h } = size()
    setViewport(fitViewport(tables, positions, w, h))
  }

  // First drawing in a project with no dragged tables: frame everything.
  const fitted = useRef(false)
  useEffect(() => {
    if (fitted.current || tables.length === 0) return
    fitted.current = true
    if (Object.keys(saved).length === 0) fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tables])

  // The sidebar asked to center the selected table.
  useEffect(() => {
    if (centerSeq === 0 || !selected) return
    const p = positions[selected]
    const t = tables.find((x) => x.name.toLowerCase() === selected)
    if (!p || !t) return
    const { w, h } = size()
    setViewport((v) => ({ ...v, x: w / 2 - (p.x + BOX_WIDTH / 2) * v.scale, y: h / 2 - (p.y + boxHeight(t) / 2) * v.scale }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerSeq])

  if (gitFolder.status === 'loading')
    return (
      <div className="tree-state" role="status">
        Loading…
      </div>
    )
  if (gitFolder.status === 'error')
    return (
      <div className="tree-state" role="alert">
        <p>{gitFolder.message}</p>
        <Button variant="primary" type="button" onClick={reloadGit}>
          Retry
        </Button>
      </div>
    )
  if (!linked) return <LinkRepo missing={gitFolder.folder.state === 'missing'} />

  const retry = () => void schema.load(workspace.id)
  if (!data) {
    if (status === 'error')
      return (
        <div className="tree-state" role="alert">
          <p>Could not read the schema.</p>
          <Button variant="primary" type="button" onClick={retry}>
            Retry
          </Button>
        </div>
      )
    return (
      <div className="tree-state" role="status">
        Reading the schema…
      </div>
    )
  }
  if (data.files.length === 0) return <div className="empty schema-empty">No SQL migrations or schema.prisma found.</div>

  const marks = [...(diff?.tables.values() ?? [])]
  const move = (key: string, p: Point) => {
    const next = { ...saved, [key]: p }
    setSaved(next)
    savePositions(workspace.id, next, tables)
  }
  return (
    <section className="database" aria-label="Database">
      <SchemaBar
        tables={tables.length}
        added={marks.filter((m) => m === 'added').length}
        changed={marks.filter((m) => m === 'changed').length}
        removed={diff?.removed.length ?? 0}
        warnings={data.current.warnings}
        stale={status === 'error'}
        onFit={fit}
        onZoom={(f) => {
          const { w, h } = size()
          setViewport((v) => zoomAt(v, w / 2, h / 2, f))
        }}
        onOpen={openFile}
        onRetry={retry}
      />
      <div className="schema-area" ref={areaRef}>
        {tables.length === 0 ? (
          <div className="empty schema-empty">No tables yet.</div>
        ) : (
          <SchemaDiagram
            tables={tables}
            diff={diff!}
            positions={positions}
            viewport={viewport}
            selected={selected}
            onViewport={setViewport}
            onSelect={(k) => schema.select(k)}
            onMove={move}
          />
        )}
      </div>
    </section>
  )
}

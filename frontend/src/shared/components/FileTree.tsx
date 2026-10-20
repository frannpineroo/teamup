import { memo, useCallback, useMemo, useState } from 'react'
import type { GitChange } from '../../client/types'
import { changedDirs, flattenTree, withDeleted } from '../../lib/files'
import { useVirtualList } from '../../lib/virtual'
import type { FileNode } from '../../types'

const MARK: Record<GitChange['kind'], string> = { modified: 'M', added: 'A', deleted: 'D' }

const TREE_ROW = 24
const INDENT = 12
const PAD = 8

/** Only the root is open by default; `toggled` holds the folders flipped from that. */
const DEFAULT_OPEN_DEPTH = 1

/** The project's files as an explorer: folders open and close, each level has its indent
 * guide, changed files carry their git letter, folders with changes inside carry a dot, and
 * deleted files stay in place, struck through. Virtualized for large repositories. */
export function FileTree({
  root,
  selected,
  kinds,
  onOpen,
}: {
  root: FileNode
  selected: string | null
  kinds: Record<string, GitChange['kind']>
  onOpen: (path: string) => void
}) {
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set())
  const deleted = useMemo(() => Object.keys(kinds).filter((p) => kinds[p] === 'deleted'), [kinds])
  const tree = useMemo(() => withDeleted(root, deleted), [root, deleted])
  const dirty = useMemo(() => changedDirs(Object.keys(kinds)), [kinds])
  const rows = useMemo(
    () => flattenTree(tree, (node, depth) => (!node.name || depth < DEFAULT_OPEN_DEPTH) !== toggled.has(node.path))
      .filter(({ node }) => Boolean(node.name))
      .map((row) => ({ ...row, depth: tree.name ? row.depth : Math.max(0, row.depth - 1) })),
    [tree, toggled],
  )
  const estimateSize = useCallback(() => TREE_ROW, [])
  const getKey = useCallback((i: number) => rows[i].node.path, [rows])
  const { listRef, items, totalSize } = useVirtualList({ count: rows.length, estimateSize, getKey })
  const toggle = useCallback(
    (path: string) =>
      setToggled((prev) => {
        const next = new Set(prev)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        return next
      }),
    [],
  )

  return (
    <div ref={listRef} className="tree-list" style={{ height: totalSize }}>
      {items.map(({ index, key, start }) => {
        const { node, depth } = rows[index]
        return (
          <div key={key} className="tree-row" style={{ top: start, height: TREE_ROW }}>
            <TreeRowButton
              node={node}
              depth={depth}
              open={(depth < (tree.name ? DEFAULT_OPEN_DEPTH : 0)) !== toggled.has(node.path)}
              selected={selected === node.path}
              kind={kinds[node.path]}
              dirty={dirty.has(node.path)}
              onOpen={onOpen}
              onToggle={toggle}
            />
          </div>
        )
      })}
    </div>
  )
}

const TreeRowButton = memo(function TreeRowButton({
  node,
  depth,
  open,
  selected,
  kind,
  dirty,
  onOpen,
  onToggle,
}: {
  node: FileNode
  depth: number
  open: boolean
  selected: boolean
  kind: GitChange['kind'] | undefined
  dirty: boolean
  onOpen: (path: string) => void
  onToggle: (path: string) => void
}) {
  const guides = Array.from({ length: depth }, (_, d) => (
    <span key={d} className="tree-guide" style={{ left: PAD + d * INDENT + 5 }} aria-hidden />
  ))
  const style = { paddingLeft: PAD + depth * INDENT }
  if (node.kind === 'file') {
    const classes = [selected ? 'on' : '', kind === 'deleted' ? 'deleted' : ''].filter(Boolean).join(' ')
    return (
      <button type="button" className={classes} style={style} onClick={() => onOpen(node.path)}>
        {guides}
        <span className="tree-name">{node.name}</span>
        {kind && <span className={`git-mark ${kind}`}>{MARK[kind]}</span>}
      </button>
    )
  }
  return (
    <button type="button" style={style} aria-expanded={open} onClick={() => onToggle(node.path)}>
      {guides}
      <span className="tree-name">
        <span aria-hidden>{open ? '▾' : '▸'}</span> {node.name}
      </span>
      {dirty && <i className="tree-dot" aria-hidden />}
    </button>
  )
})

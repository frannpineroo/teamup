import type { FileNode } from '../types'

/** Flattens a file tree into its leaves, depth-first. Used by the command palette and the
 * chat composer's "attach file" menu — neither cares about directories. */
export function walkFiles(node: FileNode, acc: FileNode[] = []): FileNode[] {
  if (node.kind === 'file') acc.push(node)
  node.children?.forEach((child) => walkFiles(child, acc))
  return acc
}

export type TreeRow = { node: FileNode; depth: number }

/** The rows currently visible in a file tree, top to bottom: every node whose ancestors are
 * all open. `isOpen` decides directories; files are always leaves. */
export function flattenTree(root: FileNode, isOpen: (node: FileNode, depth: number) => boolean): TreeRow[] {
  const rows: TreeRow[] = []
  const visit = (node: FileNode, depth: number) => {
    rows.push({ node, depth })
    if (node.kind === 'dir' && isOpen(node, depth)) node.children?.forEach((child) => visit(child, depth + 1))
  }
  visit(root, 0)
  return rows
}

/** The tree with each deleted path put back as a file, so the explorer can show it struck
 * through. Folders that no longer exist are recreated. The input tree is not modified. */
export function withDeleted(root: FileNode, deleted: string[]): FileNode {
  if (deleted.length === 0) return root
  const clone = (n: FileNode): FileNode => ({ ...n, children: n.children?.map(clone) })
  const tree = clone(root)
  for (const path of deleted) {
    const parts = path.split('/')
    let dir = tree
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts.slice(0, i + 1).join('/')
      let next = dir.children?.find((c) => c.path === p && c.kind === 'dir')
      if (!next) {
        next = { name: parts[i], path: p, kind: 'dir', children: [] }
        dir.children = [...(dir.children ?? []), next]
      }
      dir = next
    }
    if (!dir.children?.some((c) => c.path === path)) {
      dir.children = [...(dir.children ?? []), { name: parts[parts.length - 1], path, kind: 'file' }]
    }
  }
  return tree
}

/** Every folder that holds a changed path, at any depth. */
export function changedDirs(paths: string[]): Set<string> {
  const dirs = new Set<string>()
  for (const path of paths) {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }
  return dirs
}

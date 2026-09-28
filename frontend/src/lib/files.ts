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

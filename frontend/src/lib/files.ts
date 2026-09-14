import type { FileNode } from '../types'

/** Flattens a file tree into its leaves, depth-first. Used by the command palette and the
 * chat composer's "attach file" menu — neither cares about directories. */
export function walkFiles(node: FileNode, acc: FileNode[] = []): FileNode[] {
  if (node.kind === 'file') acc.push(node)
  node.children?.forEach((child) => walkFiles(child, acc))
  return acc
}

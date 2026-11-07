/** Session leaves and binary splits; row places panes side by side. */
export type PaneNode =
  | { kind: 'pane'; id: string }
  | { kind: 'split'; id: string; dir: 'row' | 'column'; ratio: number; a: PaneNode; b: PaneNode }

export function paneIds(node: PaneNode): string[] {
  return node.kind === 'pane' ? [node.id] : [...paneIds(node.a), ...paneIds(node.b)]
}

export function splitPane(root: PaneNode, target: string, dir: 'row' | 'column', newId: string, splitId: string): PaneNode {
  if (root.kind === 'pane') return root.id === target
    ? { kind: 'split', id: splitId, dir, ratio: 0.5, a: root, b: { kind: 'pane', id: newId } }
    : root
  return { ...root, a: splitPane(root.a, target, dir, newId, splitId), b: splitPane(root.b, target, dir, newId, splitId) }
}

export function removePane(root: PaneNode, id: string): PaneNode | null {
  if (root.kind === 'pane') return root.id === id ? null : root
  const a = removePane(root.a, id)
  const b = removePane(root.b, id)
  return a && b ? { ...root, a, b } : a ?? b
}

export function setSplitRatio(root: PaneNode, splitId: string, ratio: number): PaneNode {
  if (root.kind === 'pane') return root
  return root.id === splitId ? { ...root, ratio: Math.max(0.15, Math.min(0.85, ratio)) }
    : { ...root, a: setSplitRatio(root.a, splitId, ratio), b: setSplitRatio(root.b, splitId, ratio) }
}

type Rect = { x: number; y: number; w: number; h: number }
type PaneRect = Rect & { id: string }
type Divider = PaneRect & { dir: 'row' | 'column'; ratio: number }

/** One shared traversal keeps pane positions and divider coordinate systems aligned. */
function geometry(root: PaneNode) {
  const panes: PaneRect[] = []
  const dividers: Divider[] = []
  const visit = (node: PaneNode, rect: Rect) => {
    if (node.kind === 'pane') { panes.push({ id: node.id, ...rect }); return }
    dividers.push({ id: node.id, dir: node.dir, ratio: node.ratio, ...rect })
    const { x, y, w, h } = rect
    if (node.dir === 'row') {
      visit(node.a, { x, y, w: w * node.ratio, h })
      visit(node.b, { x: x + w * node.ratio, y, w: w * (1 - node.ratio), h })
    } else {
      visit(node.a, { x, y, w, h: h * node.ratio })
      visit(node.b, { x, y: y + h * node.ratio, w, h: h * (1 - node.ratio) })
    }
  }
  visit(root, { x: 0, y: 0, w: 1, h: 1 })
  return { panes, dividers }
}

export function paneRects(root: PaneNode): PaneRect[] { return geometry(root).panes }
export function paneDividers(root: PaneNode): Divider[] { return geometry(root).dividers }

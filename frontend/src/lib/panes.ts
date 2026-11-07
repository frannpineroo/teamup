/** Session leaves and binary splits. Layouts currently start with a single leaf. */
export type PaneNode =
  | { kind: 'pane'; id: string }
  | { kind: 'split'; id: string; dir: 'row' | 'column'; ratio: number; a: PaneNode; b: PaneNode }

export function paneIds(node: PaneNode): string[] {
  return node.kind === 'pane' ? [node.id] : [...paneIds(node.a), ...paneIds(node.b)]
}

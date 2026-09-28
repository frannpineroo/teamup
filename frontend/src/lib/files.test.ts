import { describe, expect, it } from 'vitest'
import type { FileNode } from '../types'
import { flattenTree } from './files'

const file = (path: string): FileNode => ({ name: path.split('/').pop()!, path, kind: 'file' })
const dir = (path: string, children: FileNode[]): FileNode => ({ name: path.split('/').pop() ?? '', path, kind: 'dir', children })

const root = dir('', [dir('src', [file('src/a.ts'), dir('src/deep', [file('src/deep/x.ts')])]), file('README.md')])

describe('flattenTree', () => {
  it('lists the root and only descends into open directories', () => {
    const all = flattenTree(root, () => true).map((r) => [r.node.path, r.depth])
    expect(all).toEqual([['', 0], ['src', 1], ['src/a.ts', 2], ['src/deep', 2], ['src/deep/x.ts', 3], ['README.md', 1]])

    const collapsed = flattenTree(root, (n) => n.path === '').map((r) => r.node.path)
    expect(collapsed).toEqual(['', 'src', 'README.md'])
  })

  it('passes the depth to isOpen', () => {
    const rows = flattenTree(root, (_n, depth) => depth < 2).map((r) => r.node.path)
    expect(rows).toEqual(['', 'src', 'src/a.ts', 'src/deep', 'README.md'])
  })
})

import { describe, expect, it } from 'vitest'
import type { FileNode } from '../types'
import { changedDirs, flattenTree, withDeleted } from './files'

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

const repo: FileNode = {
  name: 'repo',
  path: '',
  kind: 'dir',
  children: [{ name: 'src', path: 'src', kind: 'dir', children: [file('src/a.ts')] }],
}

describe('withDeleted', () => {
  it('adds deleted paths back into the tree, creating folders as needed', () => {
    const tree = withDeleted(repo, ['src/gone.ts', 'old/x.md'])
    const src = tree.children!.find((c) => c.path === 'src')!
    expect(src.children!.map((c) => c.path)).toEqual(['src/a.ts', 'src/gone.ts'])
    expect(tree.children!.find((c) => c.path === 'old')!.children![0].path).toBe('old/x.md')
    expect(repo.children![0].children).toHaveLength(1)
  })

  it('returns the same tree when nothing is deleted', () => {
    expect(withDeleted(repo, [])).toBe(repo)
  })
})

describe('changedDirs', () => {
  it('lists every ancestor folder of a changed path', () => {
    expect([...changedDirs(['src/lib/a.ts', 'b.md'])].sort()).toEqual(['src', 'src/lib'])
  })
})

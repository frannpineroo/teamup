/**
 * `GitPort` backed by the fixture repository.
 *
 * This is the seam that makes the browser build survive once the desktop reads a real
 * clone: the Project view asks the port for a tree, a file and a diff, and does not care
 * whether the answer came from go-git or from a fixture.
 */

import type { GitDiffLine, GitFile, GitFileNode, GitPort, GitStatus } from '../types'
import { fileContents, fileTree } from './fixtures/seedData'

const MOCK_HEAD = '9f2c1ab6d5e4c3b2a1908f7e6d5c4b3a29180706'

function delay<T>(value: T, ms = 12): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms))
}

function assertSafePath(path: string): void {
  if (path.includes('..') || path.startsWith('/')) {
    throw new Error(`refusing to read outside the repository: ${path}`)
  }
}

export function createMockGit(): GitPort {
  return {
    async tree(): Promise<GitFileNode> {
      return delay(fileTree as GitFileNode)
    },

    async file(path: string): Promise<GitFile> {
      assertSafePath(path)
      const entry = fileContents[path]
      if (!entry) throw new Error(`not found in fixture repo: ${path}`)
      return delay({
        path,
        content: entry.content,
        binary: false,
        size: entry.content.length,
        sha: MOCK_HEAD,
      })
    },

    async diff(path: string): Promise<GitDiffLine[]> {
      assertSafePath(path)
      const entry = fileContents[path]
      if (!entry?.diff) return delay([])
      return delay(
        entry.diff.map((line) => ({
          type: line.type,
          text: line.text,
          oldLine: null,
          newLine: null,
        })),
      )
    },

    async status(): Promise<GitStatus> {
      const unstaged = Object.values(fileContents)
        .filter((f) => f.diff && f.diff.length > 0)
        .map((f) => f.path)
      return delay({ staged: [], unstaged, untracked: [] })
    },

    async branches(): Promise<string[]> {
      return delay([
        'main',
        'feat/mp-webhooks',
        'refactor/payment-service',
        'review/auth-timeout',
        'feat/payment-idempotency-header',
      ])
    },

    async head(): Promise<string> {
      return delay(MOCK_HEAD)
    },
  }
}

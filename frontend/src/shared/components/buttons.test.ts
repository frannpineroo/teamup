import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return name.endsWith('.tsx') && !name.includes('.test.') ? [path] : []
  })
}

/** Every `<button …>` opening tag, with braces balanced so an arrow's `>` does not end it. */
function buttonTags(src: string): string[] {
  const tags: string[] = []
  let from = 0
  for (;;) {
    const start = src.indexOf('<button', from)
    if (start < 0) return tags
    let depth = 0
    let i = start
    for (; i < src.length; i++) {
      const c = src[i]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0) break
    }
    tags.push(src.slice(start, i + 1))
    from = i + 1
  }
}

const LEGACY = /\b(?:icon-btn|link-btn)\b|className=(?:"|\{`|\{')(?:[^"`']*\s)?btn(?=[\s"`'])/

describe('buttons', () => {
  const files = sources(root).map((f) => [relative(root, f), f] as const)
  it.each(files)('%s uses Button, not the old button classes', (_name, file) => {
    const src = readFileSync(file, 'utf8')
    expect(src).not.toMatch(LEGACY)
    expect(buttonTags(src).filter((tag) => /\b(?:pill|chip)\b/.test(tag))).toEqual([])
  })
})

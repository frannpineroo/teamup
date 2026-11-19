/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync('src/index.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

function blocks(source: string): { selector: string; body: string }[] {
  const result = []
  let from = 0
  while (from < source.length) {
    const open = source.indexOf('{', from)
    if (open < 0) break
    let depth = 1
    let end = open + 1
    for (; depth > 0 && end < source.length; end++) {
      if (source[end] === '{') depth++
      if (source[end] === '}') depth--
    }
    result.push({ selector: source.slice(from, open).trim(), body: source.slice(open + 1, end - 1) })
    from = end
  }
  return result
}

it('defines each top-level selector once', () => {
  const seen = new Set<string>()
  for (const { selector } of blocks(css)) {
    if (selector.startsWith('@') || selector === ':root' || selector === '[data-theme="light"]') continue
    for (const item of selector.split(',')) {
      const normalized = item.trim().replace(/\s+/g, ' ')
      expect(seen.has(normalized), normalized).toBe(false)
      seen.add(normalized)
    }
  }
})

it('keeps colors in the two theme blocks and removes legacy tokens', () => {
  for (const { selector, body } of blocks(css)) {
    if (selector === ':root' || selector === '[data-theme="light"]') continue
    const withoutShadows = body.replace(/box-shadow\s*:[^;]+;/g, '')
    expect(withoutShadows, selector).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  }
  expect(css).not.toMatch(/var\(--(?:bg-[123]|accent(?:-2)?|live|rail|sidebar|context)\)/)
})

it('styles the team summary card', () => {
  const selectors = blocks(css).map(({ selector }) => selector)
  for (const name of ['.team-summary', '.team-summary-head']) {
    expect(selectors.some((selector) => selector.split(',').some((item) => item.trim().split(/[\s>:]/)[0] === name)), name).toBe(true)
  }
})

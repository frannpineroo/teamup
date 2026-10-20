/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/index.css', 'utf8')
const palette = (selector: string) => {
  const start = css.indexOf(selector + ' {')
  return Object.fromEntries([...css.slice(start, css.indexOf('}', start)).matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]+)/g)].map(m => [m[1], m[2]]))
}

function luminance(hex: string): number {
  if (hex.length === 4) hex = '#' + hex.slice(1).split('').map((c) => c + c).join('')
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}


for (const selector of [':root', '[data-theme="light"]']) {
  describe(`${selector} contrast`, () => {
    const tokens = { ...palette(':root'), ...palette(selector) }
    for (const foreground of ['text-2', 'text-3']) {
      for (const background of ['bg', 'bg-side', 'surface', 'hover']) {
        it(`${foreground} on ${background} meets AA`, () => {
          expect(ratio(tokens[foreground], tokens[background])).toBeGreaterThanOrEqual(4.5)
        })
      }
    }
    it('primary action meets AA', () => {
      expect(ratio(tokens['primary-fg'], tokens['primary-bg'])).toBeGreaterThanOrEqual(4.5)
    })
    for (const color of ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink']) {
      it(`${color} label meets AA on raised surfaces`, () => {
        for (const background of ['surface', 'bg-side']) expect(ratio(tokens[`label-${color}`], tokens[background])).toBeGreaterThanOrEqual(4.5)
      })
    }
  })
}

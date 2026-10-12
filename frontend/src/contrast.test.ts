/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/index.css', 'utf8')

const root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')))

function token(name: string): string {
  const m = root.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))
  if (!m) throw new Error(`missing token --${name}`)
  return m[1]
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('secondary text contrast (7.11)', () => {
  const surfaces = ['bg', 'bg-1', 'bg-2', 'bg-3']

  for (const fg of ['text-2', 'text-3']) {
    it(`--${fg} meets AA (4.5:1) on every surface`, () => {
      for (const surface of surfaces) {
        expect(ratio(token(fg), token(surface)), `${fg} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})

describe('R1 palette', () => {
  it('uses the black and gray tokens', () => {
    expect(token('bg')).toBe('#0a0a0a')
    expect(token('accent')).toBe('#d4d4d4')
  })

  it('has no brass tokens left', () => {
    expect(css).not.toMatch(/--brass/)
  })

  it('primary text on the accent meets AA', () => {
    expect(ratio(token('bg'), token('accent'))).toBeGreaterThanOrEqual(4.5)
  })
})

describe('label colors (R2)', () => {
  for (const color of ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink']) {
    it(`--label-${color} meets AA as text on every raised surface`, () => {
      for (const surface of ['bg-1', 'bg-2', 'bg-3']) {
        expect(ratio(token(`label-${color}`), token(surface)), `${color} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})

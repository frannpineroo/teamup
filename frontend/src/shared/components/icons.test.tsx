import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { icons } from './ui'

describe('line icons', () => {
  it('includes the shell and task controls', () => {
    for (const key of ['plus', 'search', 'bell', 'filter', 'tag', 'person', 'clock', 'branch', 'pr', 'sidebarLeft', 'sidebarRight', 'terminal', 'list', 'board', 'priority', 'check', 'chevronDown']) {
      expect(icons).toHaveProperty(key)
    }
  })
  for (const [name, icon] of Object.entries(icons)) {
    it(`${name} uses the common outline canvas`, () => {
      const { container } = render(icon)
      expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 24')
      for (const shape of container.querySelectorAll('[fill]')) expect(shape.getAttribute('fill')).toBe('none')
    })
  }
})

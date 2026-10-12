import { act, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CodeLines } from './CodeLines'

function scrollRoot(content: string) {
  return render(
    <div data-scroll-root>
      <CodeLines path="big.ts" content={content} />
    </div>,
  )
}

describe('CodeLines (7.13)', () => {
  it('renders only the visible window of a very long file', () => {
    const content = Array.from({ length: 50000 }, (_, i) => `const v${i} = ${i}`).join('\n')
    const { container } = scrollRoot(content)
    const rendered = container.querySelectorAll('.code-line')
    expect(rendered.length).toBeGreaterThan(0)
    expect(rendered.length).toBeLessThan(120)
    expect(container.querySelector('.gutter')?.textContent).toBe('1')
    expect(container.querySelector('.code-list')?.getAttribute('style')).toContain(`height: ${50000 * 19}px`)
  })

  it('shows every line of a short file with its number', () => {
    const { container } = scrollRoot('a\nb\nc')
    expect([...container.querySelectorAll('.gutter')].map((n) => n.textContent)).toEqual(['1', '2', '3'])
  })

  it('moves the window when the scroll position changes', () => {
    const content = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n')
    const { container } = scrollRoot(content)
    const root = container.querySelector<HTMLElement>('[data-scroll-root]')!
    // jsdom does no layout: fake the scroll offset the browser would report.
    Object.defineProperty(root, 'scrollTop', { configurable: true, value: 19 * 2000 })
    // In a browser the list's rect moves up as the scroller scrolls.
    container.querySelector<HTMLElement>('.code-list')!.getBoundingClientRect = () => ({ top: -19 * 2000 }) as DOMRect
    act(() => {
      root.dispatchEvent(new Event('scroll'))
    })
    const first = Number(container.querySelector('.gutter')?.textContent)
    expect(first).toBeGreaterThan(1500)
    expect(first).toBeLessThan(2100)
  })
})

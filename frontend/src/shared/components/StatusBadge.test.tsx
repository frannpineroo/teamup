import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { TaskStatus } from '../../types'
import { StatusBadge } from './ui'

const STATUSES: [TaskStatus, string][] = [
  ['backlog', 'Backlog'],
  ['in_progress', 'In progress'],
  ['review', 'Review'],
  ['completed', 'Completed'],
]

describe('StatusBadge (7.11)', () => {
  it.each(STATUSES)('%s carries a text label and its own icon, not only a color', (status, label) => {
    const { container } = render(<StatusBadge status={status} />)
    expect(screen.getByText(label)).toBeTruthy()
    expect(container.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
    expect(container.querySelector('.status')?.getAttribute('data-status')).toBe(status)
  })

  it('uses a different icon for each status', () => {
    const shapes = STATUSES.map(([status]) => {
      const { container, unmount } = render(<StatusBadge status={status} />)
      const html = container.querySelector('svg')!.innerHTML
      unmount()
      return html
    })
    expect(new Set(shapes).size).toBe(STATUSES.length)
  })
})

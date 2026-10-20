import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { MenuButton } from './MenuButton'

const options = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }]
it('opens, selects and restores focus on Escape', () => {
  const onChange = vi.fn()
  render(<MenuButton label="Sort" value="a" display="Alpha" options={options} onChange={onChange} />)
  const button = screen.getByRole('button', { name: 'Sort' })
  fireEvent.keyDown(button, { key: 'Enter' })
  expect(screen.getByRole('menuitemradio', { name: 'Alpha' }).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Beta' }))
  expect(onChange).toHaveBeenCalledWith('b')
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(button)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(document.activeElement).toBe(button)
})
it('keeps multi-selection open and supports arrow navigation', () => {
  const onChange = vi.fn()
  render(<MenuButton label="Label" value={['a']} display="Label" options={options} onChange={onChange} />)
  fireEvent.click(screen.getByRole('button', { name: 'Label' }))
  const alpha = screen.getByRole('menuitemcheckbox', { name: 'Alpha' })
  fireEvent.click(alpha)
  expect(onChange).toHaveBeenCalledWith([])
  expect(screen.getByRole('menu')).toBeTruthy()
  fireEvent.keyDown(alpha, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(screen.getByRole('menuitemcheckbox', { name: 'Beta' }))
})

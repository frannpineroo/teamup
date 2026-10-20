import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ResizeHandle } from './ResizeHandle'

it('supports keyboard resize, bounds and reset', () => {
  const onWidth = vi.fn()
  const { rerender } = render(<ResizeHandle pane="sidebar" side="right" width={300} label="Resize sidebar" onWidth={onWidth} />)
  const handle = screen.getByRole('separator', { name: 'Resize sidebar' })
  expect(handle.getAttribute('aria-orientation')).toBe('vertical')
  fireEvent.keyDown(handle, { key: 'ArrowRight' })
  expect(onWidth).toHaveBeenLastCalledWith(316)
  rerender(<ResizeHandle pane="sidebar" side="right" width={420} label="Resize sidebar" onWidth={onWidth} />)
  fireEvent.keyDown(handle, { key: 'ArrowRight' })
  expect(onWidth).toHaveBeenLastCalledWith(420)
  fireEvent.doubleClick(handle)
  expect(onWidth).toHaveBeenLastCalledWith(248)
})

it('allows a titlebar without pane controls on Home', async () => {
  const { TitleBar } = await import('./TitleBar')
  const { container } = render(<TitleBar />)
  expect(container.querySelector('button')).toBeNull()
})

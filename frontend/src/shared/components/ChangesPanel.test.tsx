import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { GitChange } from '../../client/types'
import { ChangesPanel } from './ChangesPanel'

const changes: GitChange[] = [
  { path: 'src/a.ts', kind: 'modified' },
  { path: 'src/new.ts', kind: 'added' },
  { path: 'old.ts', kind: 'deleted' },
]

function renderPanel(list = changes, picked: string[] = list.map((c) => c.path)) {
  const fns = { onToggle: vi.fn(), onAll: vi.fn(), onNone: vi.fn(), onOpen: vi.fn() }
  render(<ChangesPanel changes={list} selected={null} isPicked={(p) => picked.includes(p)} {...fns} />)
  return fns
}

const box = (path: string) => screen.getByRole('checkbox', { name: path }) as HTMLInputElement

describe('ChangesPanel', () => {
  it('lists every change with its kind and the pick state it is given', () => {
    renderPanel(changes, ['src/a.ts'])
    expect(screen.getByText('Changes (3)')).toBeTruthy()
    expect(box('src/a.ts').checked).toBe(true)
    expect(box('src/new.ts').checked).toBe(false)
    expect(screen.getByText('M')).toBeTruthy()
    expect(screen.getByText('A')).toBeTruthy()
    expect(screen.getByText('D')).toBeTruthy()
  })

  it('reports toggles, select all/none and opening a file', () => {
    const { onToggle, onAll, onNone, onOpen } = renderPanel()
    fireEvent.click(box('src/new.ts'))
    expect(onToggle).toHaveBeenCalledWith('src/new.ts')
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select none' }))
    expect(onAll).toHaveBeenCalledOnce()
    expect(onNone).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'src/a.ts' }))
    expect(onOpen).toHaveBeenCalledWith('src/a.ts')
  })

  it('folds with the header', () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Changes (3)' }))
    expect(screen.queryByRole('checkbox', { name: 'src/a.ts' })).toBeNull()
  })

  it('renders nothing without changes', () => {
    renderPanel([])
    expect(screen.queryByText(/Changes \(/)).toBeNull()
  })
})

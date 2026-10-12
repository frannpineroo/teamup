import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { GitMenuItem } from '../../lib/gitMenu'
import { SplitAction } from './SplitAction'

const it_ = (id: GitMenuItem['id'], label: string, reason = ''): GitMenuItem => ({ id, label, reason })

describe('SplitAction', () => {
  const groups = [[it_('commit', 'Commit', 'Nothing to commit')], [it_('push', 'Push'), it_('pull', 'Pull', 'Up to date')]]

  it('runs the suggested action from the main button', () => {
    const onRun = vi.fn()
    render(<SplitAction suggested={it_('push', 'Push')} groups={groups} onRun={onRun} />)
    fireEvent.click(screen.getByRole('button', { name: 'Push' }))
    expect(onRun).toHaveBeenCalledWith('push')
  })

  it('opens a menu with every action, the off ones disabled with their reason', () => {
    const onRun = vi.fn()
    render(<SplitAction suggested={it_('push', 'Push')} groups={groups} onRun={onRun} />)
    fireEvent.click(screen.getByRole('button', { name: 'More git actions' }))
    const commit = screen.getByRole('menuitem', { name: /Commit/ })
    expect(commit.hasAttribute('disabled')).toBe(true)
    expect(commit.textContent).toContain('Nothing to commit')
    expect(screen.getAllByRole('separator')).toHaveLength(1)
    fireEvent.click(screen.getByRole('menuitem', { name: /Push/ }))
    expect(onRun).toHaveBeenCalledWith('push')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('Escape closes the menu', () => {
    render(<SplitAction suggested={it_('push', 'Push')} groups={groups} onRun={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'More git actions' }))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('shows the busy label and stays disabled while busy', () => {
    render(<SplitAction suggested={it_('push', 'Push', 'Another git action is running')} groups={groups} busyLabel="Pushing…" onRun={() => {}} />)
    expect((screen.getByRole('button', { name: 'Pushing…' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

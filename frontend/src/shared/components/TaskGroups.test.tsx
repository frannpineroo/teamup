import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { task } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())
it('groups tasks and creates in the selected status, or renders a flat list', async () => {
  localStorage.clear()
  const ctx = await bootWorkspace({ tasks: [task('t1', { status: 'review' }), task('t2', { status: 'in_progress' }), task('t3')] }, async () => {
    const { TaskGroups } = await import('./TaskGroups')
    const { useDomain } = await import('../../store/workspace')
    function Groups() { return <TaskGroups tasks={useDomain().workspace.tasks} /> }
    return <Groups />
  })
  for (const name of ['In review', 'In progress', 'Backlog']) expect(screen.getByRole('region', { name })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'New task in In review' }))
  expect(ctx.store.newTaskStatus).toBe('review')
  act(() => ctx.store.dispatch({ type: 'set-task-query', patch: { group: 'none' } }))
  expect(screen.queryByRole('region', { name: 'In review' })).toBeNull()
  expect(screen.getByRole('button', { name: '#1 t1' })).toBeTruthy()
})

describe('priority bars', () => {
  it('only makes urgent red and exposes three, two or one bars', async () => {
    const { render } = await import('@testing-library/react')
    const { PriorityDot } = await import('./PriorityPill')
    const { container } = render(<><PriorityDot priority="urgent" /><PriorityDot priority="high" /><PriorityDot priority="medium" /><PriorityDot priority="low" /></>)
    const bars = [...container.querySelectorAll('.priority-bars')]
    expect(bars.map(bar => bar.getAttribute('data-level'))).toEqual(['3', '3', '2', '1'])
    expect(bars.filter(bar => bar.classList.contains('urgent'))).toHaveLength(1)
  })
})

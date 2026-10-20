import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { task } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

async function bootBoard() {
  localStorage.setItem('teamup.taskQuery', JSON.stringify({ layout: 'board' }))
  const ctx = await bootWorkspace(
    { tasks: [task('t1', { seq: 1, title: 'Login' }), task('t2', { seq: 2, title: 'Docs', status: 'review', description: 'Write it all down' })] },
    async () => {
      const { Tasks } = await import('../../views/Tasks')
      return <Tasks />
    },
  )
  ctx.client.mutated = []
  return ctx
}

const column = (name: string) => screen.getByRole('region', { name })

describe('Board (R2)', () => {
  beforeEach(() => localStorage.clear())

  it('always shows four columns, without layout, group or status controls', async () => {
    await bootBoard()
    for (const name of ['Backlog', 'In progress', 'Review', 'Completed']) expect(column(name)).toBeTruthy()
    expect(screen.queryByRole('tablist', { name: 'Task layout' })).toBeNull()
    expect(screen.queryByLabelText('Status')).toBeNull()
    expect(screen.queryByText(/^Group:/)).toBeNull()
    const card = screen.getByRole('button', { name: '#1 Login' }).closest('article')!
    expect(card.classList.contains('task-card')).toBe(true)
    expect(card.querySelector('.card-action svg')).toBeTruthy()
  })

  it('dropping a card on another column moves it; on its own column it does nothing', async () => {
    const ctx = await bootBoard()
    const card = within(column('Backlog')).getByRole('button', { name: '#1 Login' })
    fireEvent.dragStart(card)
    fireEvent.dragOver(column('Backlog'))
    fireEvent.drop(column('Backlog'))
    expect(ctx.client.mutated.flat()).toEqual([])
    fireEvent.dragStart(card)
    fireEvent.dragOver(column('In progress'))
    expect(column('In progress').className).toContain('drop-target')
    fireEvent.drop(column('In progress'))
    const [op] = ctx.client.mutated.flat()
    expect(op).toMatchObject({ op: 'task.update', entityId: 't1', payload: { status: 'in_progress' } })
    await act(async () => ctx.client.echo([op]))
    expect(within(column('In progress')).getByRole('button', { name: '#1 Login' })).toBeTruthy()
  })

  it('Move to from the card menu works without a mouse drag', async () => {
    const ctx = await bootBoard()
    fireEvent.click(screen.getByRole('button', { name: 'Actions for #2' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to Completed' }))
    expect(ctx.client.mutated.flat()[0]).toMatchObject({ entityId: 't2', payload: { status: 'completed' } })
  })

  it('+ on a column opens Create task with that status', async () => {
    const ctx = await bootBoard()
    fireEvent.click(within(column('Review')).getByRole('button', { name: 'New task in Review' }))
    expect(ctx.store.prompt).toBe('create-task')
    expect(ctx.store.newTaskStatus).toBe('review')
  })

})

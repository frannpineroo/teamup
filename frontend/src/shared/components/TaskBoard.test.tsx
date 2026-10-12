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

  it('shows four columns with counts and the layout is remembered', async () => {
    await bootBoard()
    expect(screen.getByRole('tab', { name: 'Board' }).getAttribute('aria-selected')).toBe('true')
    expect(within(column('Backlog')).getByText('1')).toBeTruthy()
    expect(within(column('In progress')).getByText('0')).toBeTruthy()
    expect(within(column('Review')).getByRole('button', { name: '#2 Docs' })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'List' }))
    expect(JSON.parse(localStorage.getItem('teamup.taskQuery')!).layout).toBe('list')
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

  it('the Status filter leaves only its column', async () => {
    await bootBoard()
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'review' } })
    expect(screen.queryByRole('region', { name: 'Backlog' })).toBeNull()
    expect(column('Review')).toBeTruthy()
  })
})

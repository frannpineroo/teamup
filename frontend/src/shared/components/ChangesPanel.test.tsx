import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { GitChange } from '../../client/types'
import { ChangesPanel } from './ChangesPanel'

const changes: GitChange[] = [
  { path: 'src/a.ts', kind: 'modified' },
  { path: 'src/new.ts', kind: 'added' },
  { path: 'old.ts', kind: 'deleted' },
]

function renderPanel(list = changes, busy: 'commit' | null = null, onCommit = vi.fn(async () => true)) {
  const onOpen = vi.fn()
  const view = render(<ChangesPanel changes={list} busy={busy} selected={null} onOpen={onOpen} onCommit={onCommit} />)
  return { onOpen, onCommit, view }
}

const box = (path: string) => screen.getByRole('checkbox', { name: path }) as HTMLInputElement
const commitBtn = () => screen.getByRole('button', { name: /^Commit/ }) as HTMLButtonElement
const message = () => screen.getByPlaceholderText('Commit message') as HTMLTextAreaElement

describe('ChangesPanel', () => {
  it('lists every change checked, with its kind', () => {
    renderPanel()
    expect(screen.getByText('Changes (3)')).toBeTruthy()
    expect(changes.every((c) => box(c.path).checked)).toBe(true)
    expect(screen.getByText('D')).toBeTruthy()
  })

  it('commits only the checked files with the message', async () => {
    const { onCommit } = renderPanel()
    fireEvent.click(box('src/new.ts'))
    fireEvent.change(message(), { target: { value: 'Fix a and drop old' } })
    expect(commitBtn().textContent).toBe('Commit 2 files')
    await act(async () => fireEvent.click(commitBtn()))
    expect(onCommit).toHaveBeenCalledWith(['src/a.ts', 'old.ts'], 'Fix a and drop old')
    expect(message().value).toBe('')
  })

  it('keeps the message when the commit fails', async () => {
    renderPanel(changes, null, vi.fn(async () => false))
    fireEvent.change(message(), { target: { value: 'Blocked by a hook' } })
    await act(async () => fireEvent.click(commitBtn()))
    expect(message().value).toBe('Blocked by a hook')
  })

  it('needs a message and at least one file', () => {
    renderPanel()
    expect(commitBtn().disabled).toBe(true)
    fireEvent.change(message(), { target: { value: 'msg' } })
    expect(commitBtn().disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Select none' }))
    expect(commitBtn().disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(commitBtn().textContent).toBe('Commit 3 files')
  })

  it('commits with Cmd+Enter', async () => {
    const { onCommit } = renderPanel()
    fireEvent.change(message(), { target: { value: 'Quick' } })
    await act(async () => fireEvent.keyDown(message(), { key: 'Enter', metaKey: true }))
    expect(onCommit).toHaveBeenCalled()
  })

  it('checks files that appear later and forgets ones that go away', () => {
    const { view, onCommit } = renderPanel([changes[0]])
    fireEvent.click(box('src/a.ts')) // unchecked
    view.rerender(<ChangesPanel changes={[changes[0], changes[1]]} busy={null} selected={null} onOpen={vi.fn()} onCommit={onCommit} />)
    expect(box('src/a.ts').checked).toBe(false)
    expect(box('src/new.ts').checked).toBe(true)
    expect(commitBtn().textContent).toBe('Commit 1 file')
  })

  it('opens a file and shows Committing… while busy', () => {
    const { onOpen } = renderPanel(changes, 'commit')
    fireEvent.click(screen.getByRole('button', { name: 'src/a.ts' }))
    expect(onOpen).toHaveBeenCalledWith('src/a.ts')
    expect(commitBtn().textContent).toBe('Committing…')
    expect(commitBtn().disabled).toBe(true)
  })

  it('renders nothing without changes', () => {
    renderPanel([])
    expect(screen.queryByText(/Changes \(/)).toBeNull()
  })
})

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { freshClient } from './test/boot'

vi.mock('./client', async () => (await import('./test/fakeClient')).clientMockFactory())

async function renderApp() {
  await freshClient()
  const { WorkspaceProvider } = await import('./store/workspace')
  const { default: App } = await import('./App')
  render(
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>,
  )
  await waitFor(() => expect(screen.getByTestId('connection')).toBeTruthy())
}

describe('context panel toggle (7.10)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  it('shows the panel by default and hides it on demand', async () => {
    await renderApp()
    const toggle = screen.getByRole('button', { name: 'Toggle side panel' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('aside.panel')).not.toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('aside.panel')).toBeNull()
    expect(document.querySelector('.body')?.classList.contains('no-panel')).toBe(true)
  })

  it('remembers the choice across mounts', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle side panel' }))
    document.body.innerHTML = ''
    await renderApp()
    expect(screen.getByRole('button', { name: 'Toggle side panel' }).getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('aside.panel')).toBeNull()
  })

  it('still renders when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle side panel' }))
    expect(document.querySelector('aside.panel')).toBeNull()
    vi.restoreAllMocks()
  })
})

describe('navigation semantics (7.16)', () => {
  it('marks the current view in the sidebar', async () => {
    await renderApp()
    const nav = within(document.querySelector<HTMLElement>('.sidebar')!)
    expect(nav.getByRole('button', { name: 'Overview' }).getAttribute('aria-current')).toBe('page')
    expect(nav.getByRole('button', { name: 'Tasks' }).getAttribute('aria-current')).toBeNull()
    fireEvent.click(nav.getByRole('button', { name: 'Tasks' }))
    expect(nav.getByRole('button', { name: 'Tasks' }).getAttribute('aria-current')).toBe('page')
  })

  it('exposes the task filter as tabs', async () => {
    await renderApp()
    fireEvent.click(within(document.querySelector<HTMLElement>('.sidebar')!).getByRole('button', { name: 'Tasks' }))
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toContain('Backlog')
    expect(tabs.filter((t) => t.getAttribute('aria-selected') === 'true')).toHaveLength(1)
  })
})


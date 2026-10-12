import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { GitSync } from '../../client/types'
import { SyncControls } from './SyncControls'

const base: GitSync = { upstream: 'origin/main', ahead: 0, behind: 0, detached: false, hasRemote: true }

function renderWith(sync: GitSync | null, busy: 'push' | null = null) {
  const onPull = vi.fn()
  const onPush = vi.fn()
  render(<SyncControls sync={sync} busy={busy} onPull={onPull} onPush={onPush} />)
  const pull = screen.getByRole('button', { name: 'Pull' }) as HTMLButtonElement
  const push = screen.getByRole('button', { name: /^(Push|Publish)$/ }) as HTMLButtonElement
  return { onPull, onPush, pull, push }
}

describe('SyncControls', () => {
  it('shows ahead and behind and enables what has work to do', () => {
    const { pull, push, onPull, onPush } = renderWith({ ...base, ahead: 2, behind: 1 })
    expect(screen.getByText('↑2 ↓1')).toBeTruthy()
    expect(pull.disabled).toBe(false)
    expect(push.disabled).toBe(false)
    fireEvent.click(pull)
    fireEvent.click(push)
    expect(onPull).toHaveBeenCalled()
    expect(onPush).toHaveBeenCalled()
  })

  it('disables both when up to date', () => {
    const { pull, push } = renderWith(base)
    expect(pull.disabled).toBe(true)
    expect(push.disabled).toBe(true)
    expect(pull.title).toContain('Up to date')
  })

  it('offers Publish without an upstream', () => {
    const { pull, push } = renderWith({ ...base, upstream: '' })
    expect(screen.getByText('No upstream')).toBeTruthy()
    expect(push.textContent).toBe('Publish')
    expect(push.disabled).toBe(false)
    expect(pull.disabled).toBe(true)
  })

  it('disables everything without a remote or on a detached HEAD', () => {
    let r = renderWith({ ...base, upstream: '', hasRemote: false })
    expect(screen.getByText('No remote')).toBeTruthy()
    expect(r.pull.disabled && r.push.disabled).toBe(true)
    document.body.innerHTML = ''
    r = renderWith({ ...base, upstream: '', detached: true })
    expect(r.pull.disabled && r.push.disabled).toBe(true)
    expect(r.push.title).toContain('branch')
  })

  it('disables both while an action runs', () => {
    const { pull, push } = renderWith({ ...base, ahead: 1, behind: 1 }, 'push')
    expect(pull.disabled && push.disabled).toBe(true)
  })
})

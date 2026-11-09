import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { session } from '../../test/builders'
import { installFakeClient, type FakeClient } from '../../test/fakeClient'
import type { SessionApi } from '../../store/session'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

let client: FakeClient

async function renderStart() {
  const { SessionCtx } = await import('../../store/session')
  const { Start } = await import('./Start')
  const api = {
    session: client.sessionValue!,
    screen: { kind: 'home' },
    notice: null,
    openProject: vi.fn(),
    goHome: vi.fn(),
    lost: vi.fn(),
    closeProject: vi.fn(),
    refresh: vi.fn(async () => client.sessionValue!),
    clearNotice: vi.fn(),
    signOut: vi.fn(),
  } as unknown as SessionApi
  render(
    <SessionCtx.Provider value={api}>
      <Start />
    </SessionCtx.Provider>,
  )
  return api
}

describe('Start', () => {
  beforeEach(async () => {
    client = installFakeClient()
    client.sessionValue = session()
    ;(await import('../../store/terminal')).resetTerminalStore()
  })

  it('offers one entry per installed CLI and a shell, then the missing ones', async () => {
    await renderStart()
    expect(await screen.findByRole('button', { name: 'New Claude Code terminal' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'New shell' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Codex/ }).textContent).toContain('Not installed')
  })

  it('opens a terminal from an entry', async () => {
    await renderStart()
    fireEvent.click(await screen.findByRole('button', { name: 'New shell' }))
    await waitFor(() => expect(client.terminal.open).toHaveBeenCalledWith('', '', 80, 24, undefined))
  })

  it('detects the CLIs again on demand', async () => {
    await renderStart()
    fireEvent.click(await screen.findByRole('button', { name: 'Detect again' }))
    await waitFor(() => expect(client.terminal.clis).toHaveBeenCalledWith(true))
  })

  it('keeps the project actions and Recent', async () => {
    await renderStart()
    expect(screen.getByRole('button', { name: 'Open folder…' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Clone from Git URL…' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Join with invitation…' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Recent' })).toBeTruthy()
  })

  it('shows no terminal entries where the terminal is not supported', async () => {
    client.terminal.supported.mockResolvedValue(false)
    await renderStart()
    await waitFor(() => expect(client.terminal.supported).toHaveBeenCalled())
    await screen.findByRole('heading', { name: 'Recent' })
    expect(screen.queryByRole('button', { name: 'New shell' })).toBeNull()
  })
})

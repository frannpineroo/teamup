import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { session } from '../../test/builders'
import { installFakeClient, type FakeClient } from '../../test/fakeClient'
import type { SessionApi } from '../../store/session'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

let client: FakeClient
beforeEach(async () => {
  client = installFakeClient()
  client.sessionValue = session()
  ;(await import('../../store/terminal')).resetTerminalStore()
  ;(await import('../../store/alerts')).resetAlertsStore()
})

async function renderAlerts() {
  const { SessionCtx } = await import('../../store/session')
  const { Alerts, useAlertsRunning } = await import('./Alerts')
  const Shell = () => {
    useAlertsRunning()
    return <Alerts />
  }
  const { terminal } = await import('../../store/terminal')
  const ws = client.sessionValue!.workspaces[0]
  const api = { session: client.sessionValue!, screen: { kind: 'project', id: ws.id } } as unknown as SessionApi
  render(
    <SessionCtx.Provider value={api}>
      <Shell />
    </SessionCtx.Provider>,
  )
  await act(async () => {
    terminal.setProject(ws.id)
    await terminal.openTab('claude')
    await terminal.openTab('claude')
  })
  return { terminal, projectName: ws.name }
}

describe('Alerts', () => {
  it('shows the alert with its project, and Dismiss removes only the alert', async () => {
    const { terminal, projectName } = await renderAlerts()
    act(() => client.terminal.emitWaiting('term-1', 'Claude Code'))
    expect(screen.getByText('Claude Code is waiting')).toBeTruthy()
    expect(screen.getByText(`${projectName} · Claude Code`)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Claude Code is waiting')).toBeNull()
    expect(terminal.getState().waiting).toEqual(['term-1'])
  })

  it('clicking the alert opens the tab and removes the alert', async () => {
    const { terminal } = await renderAlerts()
    act(() => client.terminal.emitWaiting('term-1', 'Claude Code'))
    fireEvent.click(screen.getByRole('button', { name: /Claude Code is waiting/ }))
    expect(terminal.getState().activeId).toBe('term-1')
    expect(screen.queryByText('Claude Code is waiting')).toBeNull()
  })
})

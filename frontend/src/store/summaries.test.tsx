import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SummaryEvent, SummariesResponse } from '../types'
import { freshClient } from '../test/boot'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

describe('useSummaries', () => {
  afterEach(() => vi.resetModules())

  it('loads on mount and refetches only for this workspace summary events', async () => {
    const client = await freshClient()
    const summaries = vi.spyOn(client, 'summaries')
    const first: SummariesResponse = { enabled: true, team: null, attention: [], branches: [], agents: [] }
    client.summariesResponse = first
    const { useSummaries } = await import('./summaries')
    const { result } = renderHook(() => useSummaries('ws-1'))
    await waitFor(() => expect(result.current.data).toBe(first))
    expect(summaries).toHaveBeenCalledWith('ws-1')

    const second = { ...first, team: { scope: 'team', subjectId: 'ws-1', headline: 'Updated', bullets: [], status: 'fresh', generatedAt: '2026-11-19T10:00:00Z', model: null } }
    client.summariesResponse = second
    act(() => client.emitSummary({ workspaceId: 'another', scope: 'team', subjectId: 'another', status: 'stale', generatedAt: null } as SummaryEvent))
    expect(summaries).toHaveBeenCalledTimes(1)
    act(() => client.emitSummary({ workspaceId: 'ws-1', scope: 'team', subjectId: 'ws-1', status: 'stale', generatedAt: null }))
    await waitFor(() => expect(result.current.data).toBe(second))
    expect(summaries).toHaveBeenCalledTimes(2)
  })
})

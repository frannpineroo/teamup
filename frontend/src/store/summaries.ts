import { useEffect, useState } from 'react'
import { client } from '../client'
import type { AgentRunTarget, SummariesResponse } from '../types'

export function useSummaries(workspaceId: string): { data: SummariesResponse | null; loading: boolean } {
  const [data, setData] = useState<SummariesResponse | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    const refresh = async () => {
      setLoading(true)
      try {
        const next = await client.summaries(workspaceId)
        if (active) setData(next)
      } catch {
        // Keep the last response so a transient request failure does not blank the card.
      } finally {
        if (active) setLoading(false)
      }
    }
    const unsubscribe = client.onSummary((event) => {
      if (event.workspaceId === workspaceId) void refresh()
    })
    setData(null)
    void refresh()
    return () => {
      active = false
      unsubscribe()
    }
  }, [workspaceId])

  return { data, loading }
}

export function useAgentRunTargets(runIDs: string[], localTerminalIDs: string, refreshKey: unknown): Record<string, AgentRunTarget | null> {
  const key = [...new Set(runIDs)].sort().join('\u0000')
  const [targets, setTargets] = useState<Record<string, AgentRunTarget | null>>({})

  useEffect(() => {
    let active = true
    const ids = key ? key.split('\u0000') : []
    setTargets({})
    void Promise.all(ids.map(async (id) => [id, await client.agentRunTarget(id).catch(() => null)] as const)).then((entries) => {
      if (active) setTargets(Object.fromEntries(entries))
    })
    return () => {
      active = false
    }
  }, [key, localTerminalIDs, refreshKey])

  return targets
}

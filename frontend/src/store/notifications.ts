import { useCallback, useEffect, useRef, useState } from 'react'
import { isWorkEvent } from '../lib/privacy'
import type { ActivityEvent } from '../types'
import { useDomain } from './workspace'

const MAX = 3
const TTL_MS = 5000
const FRESH_MS = 2 * 60 * 1000

/** Work done by teammates, as short-lived notifications. Events already there when the
 * project loaded, old ones (a resync replaying history) and the viewer's own never show. */
export function useActivityNotifications() {
  const { workspace, currentUserId } = useDomain()
  const seen = useRef<Set<string> | null>(null)
  const [items, setItems] = useState<ActivityEvent[]>([])
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: string) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setItems((prev) => prev.filter((e) => e.id !== id))
  }, [])

  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(workspace.events.map((e) => e.id))
      return
    }
    const known = seen.current
    // Events arrive newest first; notifications read oldest to newest.
    const fresh = workspace.events
      .filter((e) => !known.has(e.id) && isWorkEvent(e) && e.actorId !== currentUserId && Date.now() - Date.parse(e.at) < FRESH_MS)
      .reverse()
    for (const e of workspace.events) known.add(e.id)
    if (fresh.length === 0) return
    setItems((prev) => {
      const next = [...prev, ...fresh]
      for (const gone of next.slice(0, Math.max(0, next.length - MAX))) {
        clearTimeout(timers.current.get(gone.id))
        timers.current.delete(gone.id)
      }
      return next.slice(-MAX)
    })
    for (const e of fresh) timers.current.set(e.id, setTimeout(() => dismiss(e.id), TTL_MS))
  }, [workspace.events, currentUserId, dismiss])

  useEffect(() => {
    const live = timers.current
    return () => live.forEach(clearTimeout)
  }, [])

  return { items, dismiss }
}

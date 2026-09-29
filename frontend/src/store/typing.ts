/**
 * Who is typing in which thread. Ephemeral and per device: fed by `onTyping` frames, never
 * stored. Same pattern as `composer.ts`: an imperative store with per-thread subscriptions,
 * so a frame re-renders only the conversation that shows that thread.
 */
import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react'

export const TYPING_TTL_MS = 5000
export const TYPING_THROTTLE_MS = 3000

type Listener = () => void

export type TypingApi = {
  note: (threadId: string, actorId: string) => void
  clear: (threadId: string, actorId: string) => void
  get: (threadId: string) => string[]
  subscribe: (threadId: string, listener: Listener) => () => void
}

const EMPTY: string[] = []

export function createTypingApi({ ttlMs = TYPING_TTL_MS } = {}): TypingApi {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const actors = new Map<string, string[]>()
  const listeners = new Map<string, Set<Listener>>()
  const emit = (threadId: string) => listeners.get(threadId)?.forEach((l) => l())
  const key = (threadId: string, actorId: string) => `${threadId}\u0000${actorId}`

  const clear = (threadId: string, actorId: string) => {
    const k = key(threadId, actorId)
    const timer = timers.get(k)
    if (timer) clearTimeout(timer)
    timers.delete(k)
    const current = actors.get(threadId) ?? EMPTY
    if (!current.includes(actorId)) return
    actors.set(threadId, current.filter((a) => a !== actorId))
    emit(threadId)
  }

  return {
    note(threadId, actorId) {
      const k = key(threadId, actorId)
      const old = timers.get(k)
      if (old) clearTimeout(old)
      timers.set(k, setTimeout(() => clear(threadId, actorId), ttlMs))
      const current = actors.get(threadId) ?? EMPTY
      if (current.includes(actorId)) return
      actors.set(threadId, [...current, actorId])
      emit(threadId)
    },
    clear,
    get: (threadId) => actors.get(threadId) ?? EMPTY,
    subscribe(threadId, listener) {
      let set = listeners.get(threadId)
      if (!set) listeners.set(threadId, (set = new Set()))
      set.add(listener)
      return () => {
        set!.delete(listener)
      }
    },
  }
}

export const TypingCtx = createContext<TypingApi | null>(null)

/** Actor ids typing in any of `threadIds`, in arrival order, without duplicates. */
export function useTyping(threadIds: string[]): string[] {
  const api = useContext(TypingCtx)
  const idsKey = threadIds.join('|')
  const subscribe = useCallback(
    (l: Listener) => {
      if (!api) return () => {}
      const offs = threadIds.map((id) => api.subscribe(id, l))
      return () => offs.forEach((off) => off())
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, idsKey],
  )
  const snapshotKey = useSyncExternalStore(subscribe, () => (api ? threadIds.map((id) => api.get(id).join(',')).join('|') : ''))
  return useMemo(() => [...new Set(snapshotKey.split(/[|,]/).filter(Boolean))], [snapshotKey])
}

export function typingText(names: string[]): string | null {
  if (names.length === 0) return null
  if (names.length === 1) return `${names[0]} is typing…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`
  return 'Several people are typing…'
}

/**
 * Corte 7.7: `chatDrafts` / `composerFocus` used to live on `UiContext` (see
 * `workspace.tsx`'s history). That kept them out of `DomainContext` (good for
 * Sidebar/Overview/Activity/Tasks), but any `useWorkspace()` consumer -- and, worse, a
 * single combined "composer" context holding the whole `chatDrafts` map -- would still
 * re-render on *every* keystroke in *any* composer, because a plain React Context
 * broadcasts its new value object to every consumer regardless of which field changed.
 *
 * This module is the third context: an imperative, non-React store (`ComposerApi`) exposed
 * through `ComposerCtx`. Its own context *value* (the `ComposerApi` object) never changes
 * reference for the lifetime of a `WorkspaceProvider`, so merely calling `useContext` on it
 * is inert. Real updates are delivered through per-slice `useSyncExternalStore`
 * subscriptions (`useChatDraft`, `useComposerFocus`), so a component that reads one
 * draft is never notified when another draft -- or a composer-focus bump -- changes. Since
 * 8.3 drafts are keyed by the teammate a message goes to (Team's one-to-one composer).
 */
import { createContext, useCallback, useContext, useSyncExternalStore } from 'react'
import type { Id } from '../domain/types'

type Listener = () => void

export type ComposerApi = {
  getChatDraft: (sessionId: Id) => string
  subscribeChatDraft: (sessionId: Id, listener: Listener) => () => void
  setChatDraft: (sessionId: Id, text: string) => void
  getComposerFocus: () => number
  subscribeComposerFocus: (listener: Listener) => () => void
  bumpComposerFocus: () => void
}

const EMPTY_DRAFTS: Record<Id, string> = {}

function notify(listeners: Set<Listener>) {
  for (const listener of listeners) listener()
}

/** One instance lives for the lifetime of a `WorkspaceProvider` (created once via
 * `useState(() => createComposerApi())`, mirroring how `entities`/`ui` are seeded). */
export function createComposerApi(): ComposerApi {
  let chatDrafts: Record<Id, string> = EMPTY_DRAFTS
  let composerFocus = 0
  const perSessionListeners = new Map<Id, Set<Listener>>()
  const composerFocusListeners = new Set<Listener>()

  return {
    getChatDraft: (sessionId) => chatDrafts[sessionId] ?? '',
    subscribeChatDraft: (sessionId, listener) => {
      let listeners = perSessionListeners.get(sessionId)
      if (!listeners) {
        listeners = new Set()
        perSessionListeners.set(sessionId, listeners)
      }
      listeners.add(listener)
      return () => {
        listeners!.delete(listener)
        if (listeners!.size === 0) perSessionListeners.delete(sessionId)
      }
    },
    setChatDraft: (sessionId, text) => {
      chatDrafts = { ...chatDrafts, [sessionId]: text }
      const listeners = perSessionListeners.get(sessionId)
      if (listeners) notify(listeners)
    },
    getComposerFocus: () => composerFocus,
    subscribeComposerFocus: (listener) => {
      composerFocusListeners.add(listener)
      return () => composerFocusListeners.delete(listener)
    },
    bumpComposerFocus: () => {
      composerFocus += 1
      notify(composerFocusListeners)
    },
  }
}

export const ComposerCtx = createContext<ComposerApi | null>(null)

/** Raw escape hatch onto the imperative API. The context value itself is stable (never
 * changes reference), so calling this alone never causes a re-render; only the
 * `useSyncExternalStore`-based hooks below actually subscribe to anything. Prefer those
 * over reading the API directly. */
export function useComposerApi(): ComposerApi {
  const ctx = useContext(ComposerCtx)
  if (!ctx) throw new Error('useComposerApi outside provider')
  return ctx
}

/** Subscribes to exactly one session's draft. This is the per-pane isolation primitive: two
 * `useChatDraft` calls with different `sessionId`s never re-render each other, and neither
 * re-renders on `composerFocus` changes or on any `DomainContext`/`UiContext`
 * update (presence included). */
export function useChatDraft(sessionId: Id): string {
  const api = useComposerApi()
  const subscribe = useCallback(
    (listener: Listener) => api.subscribeChatDraft(sessionId, listener),
    [api, sessionId],
  )
  const getSnapshot = useCallback(() => api.getChatDraft(sessionId), [api, sessionId])
  return useSyncExternalStore(subscribe, getSnapshot)
}

/** Bumped by the `focus-composer` action to steal focus into whichever composer textarea is
 * mounted (Team's one-to-one composer). */
export function useComposerFocus(): number {
  const api = useComposerApi()
  return useSyncExternalStore(api.subscribeComposerFocus, api.getComposerFocus)
}

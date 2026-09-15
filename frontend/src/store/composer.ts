/**
 * Corte 7.7: `chatDrafts` / `askDraft` / `composerFocus` used to live on `UiContext` (see
 * `workspace.tsx`'s history). That kept them out of `DomainContext` (good for
 * Sidebar/Overview/Activity/Tasks), but any `useWorkspace()` consumer -- and, worse, a
 * single combined "composer" context holding the whole `chatDrafts` map -- would still
 * re-render on *every* keystroke in *any* chat pane, because a plain React Context
 * broadcasts its new value object to every consumer regardless of which field changed.
 *
 * This module is the third context: an imperative, non-React store (`ComposerApi`) exposed
 * through `ComposerCtx`. Its own context *value* (the `ComposerApi` object) never changes
 * reference for the lifetime of a `WorkspaceProvider`, so merely calling `useContext` on it
 * is inert. Real updates are delivered through per-slice `useSyncExternalStore`
 * subscriptions (`useChatDraft`, `useAskDraft`, `useComposerFocus`), so a component that
 * reads one session's draft is never notified when another session's draft -- or the ask
 * composer's draft, or a composer-focus bump -- changes. That per-session isolation is the
 * whole point of `useChatDraft(sessionId)`: two chat panes with different `sessionId`s never
 * re-render each other (see the "pane inactivo no se entere del draft del pane activo"
 * requirement in the 7.7 plan).
 *
 * `useComposer()` re-combines everything for `useWorkspace()`'s legacy merge and other
 * call sites that genuinely want the full picture; it re-renders on any composer edit, same
 * as before 7.7, which is acceptable there (see `useWorkspace`'s docstring).
 */
import { createContext, useCallback, useContext, useSyncExternalStore } from 'react'
import type { Id } from '../domain/types'

type Listener = () => void

export type ComposerApi = {
  getChatDraft: (sessionId: Id) => string
  subscribeChatDraft: (sessionId: Id, listener: Listener) => () => void
  setChatDraft: (sessionId: Id, text: string) => void
  getAllChatDrafts: () => Record<Id, string>
  subscribeAllChatDrafts: (listener: Listener) => () => void
  getAskDraft: () => string
  subscribeAskDraft: (listener: Listener) => () => void
  setAskDraft: (text: string) => void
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
  let askDraft = ''
  let composerFocus = 0
  const perSessionListeners = new Map<Id, Set<Listener>>()
  const allDraftsListeners = new Set<Listener>()
  const askDraftListeners = new Set<Listener>()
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
      notify(allDraftsListeners)
    },
    getAllChatDrafts: () => chatDrafts,
    subscribeAllChatDrafts: (listener) => {
      allDraftsListeners.add(listener)
      return () => allDraftsListeners.delete(listener)
    },
    getAskDraft: () => askDraft,
    subscribeAskDraft: (listener) => {
      askDraftListeners.add(listener)
      return () => askDraftListeners.delete(listener)
    },
    setAskDraft: (text) => {
      askDraft = text
      notify(askDraftListeners)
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
 * `useSyncExternalStore`-based hooks below actually subscribe to anything. Prefer those, or
 * `useComposer()`, over reading the API directly. */
export function useComposerApi(): ComposerApi {
  const ctx = useContext(ComposerCtx)
  if (!ctx) throw new Error('useComposerApi outside provider')
  return ctx
}

/** Subscribes to exactly one session's draft. This is the per-pane isolation primitive: two
 * `useChatDraft` calls with different `sessionId`s never re-render each other, and neither
 * re-renders on `askDraft`/`composerFocus` changes or on any `DomainContext`/`UiContext`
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

function useAllChatDrafts(): Record<Id, string> {
  const api = useComposerApi()
  return useSyncExternalStore(api.subscribeAllChatDrafts, api.getAllChatDrafts)
}

/** The single ask-composer's draft (`ContextPanel`). Not per-session -- there is only one
 * ask composer at a time -- but still isolated from chat drafts and from presence. */
export function useAskDraft(): string {
  const api = useComposerApi()
  return useSyncExternalStore(api.subscribeAskDraft, api.getAskDraft)
}

/** Bumped by the `focus-composer` action to steal focus into whichever composer textarea is
 * mounted (chat pane or ask composer). */
export function useComposerFocus(): number {
  const api = useComposerApi()
  return useSyncExternalStore(api.subscribeComposerFocus, api.getComposerFocus)
}

export type Composer = {
  chatDrafts: Record<Id, string>
  askDraft: string
  composerFocus: number
}

/** Combined composer state -- the third leg of the `useDomain()` / `useUi()` /
 * `useComposer()` split. Used by `useWorkspace()`'s merge and by anything that genuinely
 * needs every draft at once (there is none yet outside `useWorkspace()`). Subscribing here
 * re-renders on *any* composer edit (any pane's draft, the ask draft, or a composer-focus
 * bump) -- for a single chat pane, use `useChatDraft(sessionId)` instead, or this defeats
 * the per-pane isolation 7.7 exists for. */
export function useComposer(): Composer {
  const chatDrafts = useAllChatDrafts()
  const askDraft = useAskDraft()
  const composerFocus = useComposerFocus()
  return { chatDrafts, askDraft, composerFocus }
}

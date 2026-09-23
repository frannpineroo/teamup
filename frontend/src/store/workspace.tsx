import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { BootScreen } from '../components/BootScreen'
import { client } from '../client'
import { ComposerCtx, createComposerApi, useComposer, type ComposerApi } from './composer'
import type { ConnectionStatus, GitFileNode } from '../client/types'
import { applyOps } from '../domain/apply'
import { localId, makeOp, type AnyOp, type OpAuthor } from '../domain/ops'
import { fromSnapshot } from '../domain/snapshot'
import { emptyEntities, type Entities, type Id, type OrgRole, type Presence } from '../domain/types'
import { viewerFor } from '../domain/visibility'
import { nid } from '../lib/names'
import {
  buildChat,
  buildWorkspace,
  fileThreadId,
  taskThreadId,
  visibleChatIds,
  type GitFileCache,
  type PresenceOverrides,
} from './selectors'
import type { LoadState } from './status'
import type {
  ChatSession,
  Focus,
  Member,
  PromptKind,
  TaskStatus,
  Toast,
  View,
  Workspace,
} from '../types'

type Action =
  | { type: 'set-view'; view: View }
  | { type: 'open-task'; id: string }
  | { type: 'close-task' }
  | { type: 'open-file'; path: string }
  | { type: 'open-member'; id: string }
  | { type: 'open-pr'; number: number }
  | { type: 'set-filter'; filter: TaskStatus | 'all' }
  | { type: 'set-palette'; open: boolean }
  | { type: 'set-prompt'; prompt: PromptKind | null }
  | { type: 'set-ask'; text: string }
  | { type: 'focus-composer' }
  | { type: 'toast'; text: string }
  | { type: 'dismiss-toast'; id: string }
  | { type: 'send-message'; body: string; as?: string; sessionId?: string }
  | { type: 'ask-agent'; body: string; agentId?: string; sessionId?: string }
  | { type: 'create-task'; title: string }
  | { type: 'update-task'; taskId: string; patch: { title?: string; description?: string; branch?: string | null } }
  | { type: 'assign'; taskId: string; memberId: string }
  | { type: 'unassign'; taskId: string; memberId: string }
  | { type: 'add-checklist-item'; taskId: string; text: string }
  | { type: 'update-checklist-item'; itemId: string; patch: { text?: string; done?: boolean } }
  | { type: 'remove-checklist-item'; itemId: string }
  | { type: 'move-checklist-item'; taskId: string; itemId: string; toIndex: number }
  | { type: 'set-status'; taskId: string; status: TaskStatus }
  | { type: 'start-agent'; agentId: string; taskId?: string }
  | { type: 'review-file'; path: string }
  | { type: 'accept-file'; path: string }
  | { type: 'reject-file'; path: string }
  | { type: 'set-chat-draft'; sessionId: string; text: string }
  | { type: 'set-chat-model'; sessionId: string; model: string }
  | { type: 'set-chat-branch'; sessionId: string; branch: string }
  | { type: 'set-chat-agent'; sessionId: string; agentId: string }
  | { type: 'attach-chat'; sessionId: string; kind: 'file' | 'mcp'; value: string }
  | { type: 'detach-chat'; sessionId: string; kind: 'file' | 'mcp'; value: string }
  | { type: 'new-chat-tab'; agentId?: string }
  | { type: 'select-chat-tab'; id: string }
  | { type: 'close-chat-tab'; id: string }
  | { type: 'split-right' }
  | { type: 'unsplit-pane'; id: string }

/** Stable action-dispatch identity handed to composer children (`ChatComposer`,
 * `AskComposer`) so they can mutate drafts/send messages without pulling in `useDomain()`
 * (which would tie them to every Domain change, including presence). */
export type Dispatch = (action: Action) => void

export const CHAT_MODELS = ['Claude Sonnet', 'Claude Opus', 'Codex', 'Gemini 2.5 Pro']
export const NO_WORKSPACE = 'No workspace available'
// Accepting an invitation grants org membership only; workspace access needs backend work
// (docs/PENDIENTES.md, "Para próximas fases").
const JOINED_WITHOUT_WORKSPACE = 'You joined the organization, but you have no workspace access yet.'
const MAX_SPLITS = 5
// Stable reference so `chatsForDomain` never depends on real drafts (see its definition).
const EMPTY_DRAFTS: Record<string, string> = {}

/** UI-only state: navigation, drafts, ephemeral chrome. None of this is in `entities.md` —
 * it lives on this device only and is never synced. Everything that IS shared data (tasks,
 * messages, presence...) comes from `entities`/`presence` below, sourced from the
 * `WorkspaceClient`. */
type UiState = {
  view: View
  taskId: string | null
  filePath: string | null
  memberId: string | null
  focus: Focus
  taskFilter: TaskStatus | 'all'
  paletteOpen: boolean
  prompt: PromptKind | null
  toasts: Toast[]
  activeChatId: string | null
  splitChatIds: string[]
  closedChatIds: Id[]
  presenceOverrides: PresenceOverrides
}

const initialUi: UiState = {
  view: 'overview',
  taskId: null,
  filePath: null,
  memberId: null,
  focus: { type: 'project' },
  taskFilter: 'all',
  paletteOpen: false,
  prompt: null,
  toasts: [],
  activeChatId: null,
  splitChatIds: [],
  closedChatIds: [],
  presenceOverrides: {},
}

type Store = {
  workspace: Workspace
  view: View
  taskId: string | null
  filePath: string | null
  memberId: string | null
  focus: Focus
  taskFilter: TaskStatus | 'all'
  paletteOpen: boolean
  prompt: PromptKind | null
  askDraft: string
  toasts: Toast[]
  composerFocus: number
  currentUserId: Id
  chats: ChatSession[]
  activeChatId: string
  splitChatIds: string[]
  currentUser: Member
  canViewAllChats: boolean
  dispatch: (action: Action) => void
  openView: (view: View) => void
  openTask: (id: string) => void
  openFile: (path: string) => void
  openMember: (id: string) => void
  openPr: (n: number) => void
  toast: (text: string) => void
  send: (body: string) => void
  ask: (body: string, agentId?: string) => void
  gitTree: LoadState
  reloadGitTree: () => void
  gitFiles: GitFileCache
  reloadGitFile: (path: string) => void
  connection: ConnectionStatus
  orgId: Id
  orgRole: OrgRole
  reloadSnapshot: () => void
}

/** Domain data + domain actions: workspace/chat state sourced from `entities`, plus the
 * actions that mutate it or navigate between views. Consumers that only need these
 * (`Sidebar`, `Overview`) do not re-render when a chat draft changes, because none of this
 * is derived from ComposerContext (`chatDrafts` / `askDraft` / `composerFocus`, moved off
 * `UiContext` in corte 7.7 -- see `composer.ts`).
 *
 * `view` lives here rather than on `UiContext` (plan puts it on UiContext) so `Sidebar` can
 * highlight the active nav item without subscribing to drafts. 7.7 may peel `view` into a
 * dedicated nav context if that stops being good enough. */
type Domain = Pick<
  Store,
  | 'orgId'
  | 'orgRole'
  | 'reloadSnapshot'
  | 'workspace'
  | 'view'
  | 'currentUserId'
  | 'currentUser'
  | 'canViewAllChats'
  | 'chats'
  | 'connection'
  | 'dispatch'
  | 'openView'
  | 'openTask'
  | 'openFile'
  | 'openMember'
  | 'openPr'
  | 'toast'
  | 'send'
  | 'ask'
  | 'gitTree'
  | 'reloadGitTree'
  | 'gitFiles'
  | 'reloadGitFile'
>

/** UI-only chrome: navigation target details and ephemeral toasts. Drafts live in
 * ComposerContext (7.7). `App` reads this via `useUi()` and does not subscribe to drafts. */
type Ui = Pick<
  Store,
  | 'taskId'
  | 'filePath'
  | 'memberId'
  | 'focus'
  | 'taskFilter'
  | 'paletteOpen'
  | 'prompt'
  | 'toasts'
  | 'splitChatIds'
  | 'dispatch'
  | 'send'
  | 'ask'
> & {
  // `Store.activeChatId` is resolved with a fallback to the first visible chat; the raw UI
  // selection can still be null right after boot, before that fallback applies.
  activeChatId: string | null
}

const DomainCtx = createContext<Domain | null>(null)
const UiCtx = createContext<Ui | null>(null)

// --- thread / agent resolution ------------------------------------------------------------
// Mirrors the old prototype's `threadOf` + `replyFor`: which conversation does a message in
// this focus belong to, and which agent should answer an explicit "ask". Every thread id it
// can return already exists in `entities` (every task and the project get one thread at
// snapshot time), so this never needs to create a thread on the fly.

function projectThreadId(entities: Entities): Id | undefined {
  return Object.values(entities.threads).find((t) => t.kind === 'project')?.id
}

function resolveThreadId(
  ui: UiState,
  entities: Entities,
  presence: Record<Id, Presence>,
): Id | undefined {
  const { focus, view } = ui
  if (focus.type === 'chat' || view === 'chat') return ui.activeChatId ?? undefined
  if (focus.type === 'task') return taskThreadId(focus.id)
  if (focus.type === 'pr') {
    const pr = Object.values(entities.pullRequests).find((p) => p.number === focus.number)
    return pr?.taskId ? taskThreadId(pr.taskId) : projectThreadId(entities)
  }
  if (focus.type === 'member') {
    const taskId = presence[focus.id]?.currentTaskId
    return taskId ? taskThreadId(taskId) : projectThreadId(entities)
  }
  if (focus.type === 'file') {
    const taskId = Object.entries(entities.filesByTask).find(([, paths]) => paths.includes(focus.path))?.[0]
    return taskId ? taskThreadId(taskId) : projectThreadId(entities)
  }
  return projectThreadId(entities)
}

function resolveAgentId(
  explicit: Id | undefined,
  ui: UiState,
  entities: Entities,
  presence: Record<Id, Presence>,
): Id | undefined {
  if (explicit) return explicit
  if (ui.focus.type === 'chat' || ui.view === 'chat') {
    const config = ui.activeChatId ? entities.chatConfigs[ui.activeChatId] : undefined
    if (config) return config.agentId
  }
  if (ui.focus.type === 'member' && entities.agents[ui.focus.id]) return ui.focus.id
  if (ui.focus.type === 'task') {
    const agentAssignee = (entities.assigneesByTask[ui.focus.id] ?? []).find((a) => entities.agents[a.actorId])
    if (agentAssignee) return agentAssignee.actorId
  }
  if (ui.focus.type === 'file') {
    const noteThreadId = fileThreadId(ui.focus.path)
    const authorId = (entities.messageIdsByThread[noteThreadId] ?? [])
      .map((id) => entities.messages[id])
      .find((m) => m && entities.agents[m.authorId])?.authorId
    if (authorId) return authorId
  }
  const working = Object.values(presence).find((p) => p.state === 'working' && entities.agents[p.actorId])
  if (working) return working.actorId
  return Object.keys(entities.agents)[0]
}

function isParticipant(entities: Entities, threadId: Id, actorId: Id): boolean {
  return (entities.participantsByThread[threadId] ?? []).some((p) => p.actorId === actorId)
}

/** A stable function identity that always calls the *latest* `fn` passed in on the most
 * recent render. `dispatch`/`send`/`ask` read `ui`/`entities` directly (not only through
 * `setUi`'s functional updater) and, between them, touch nearly every field of `ui` -- there
 * is no small, correct dependency list for `DomainContext`'s memo that would keep them fresh
 * without re-including `ui` wholesale (defeating the point of splitting `DomainContext` from
 * `UiContext`). Routing calls through a ref sidesteps that: the identity handed to consumers
 * never changes, but it always invokes whichever closure was created on the most recent
 * render, so it is never actually stale. */
function useStableCallback<Args extends unknown[]>(fn: (...args: Args) => void): (...args: Args) => void {
  const ref = useRef(fn)
  ref.current = fn
  return useCallback((...args: Args) => ref.current(...args), [])
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [entities, setEntities] = useState<Entities>(emptyEntities)
  const [presence, setPresence] = useState<Record<Id, Presence>>({})
  const [currentUserId, setCurrentUserId] = useState<Id | null>(null)
  const [boot, setBoot] = useState<LoadState>({ status: 'loading' })
  const [gitTree, setGitTree] = useState<GitFileNode | null>(null)
  const [gitTreeState, setGitTreeState] = useState<LoadState>({ status: 'loading' })
  const [gitFiles, setGitFiles] = useState<GitFileCache>({})
  const [connection, setConnection] = useState<ConnectionStatus>('connecting')
  const [ui, setUi] = useState<UiState>(initialUi)
  const [composerApi] = useState<ComposerApi>(() => createComposerApi())

  const workspaceIdRef = useRef<Id | null>(null)
  const lastSeqRef = useRef(0)
  // Set once an invitation is accepted, so a still-missing workspace gets its own message.
  const joinedOrgRef = useRef(false)
  // Who the snapshot is normalized for; set at boot from the session.
  const sessionViewerRef = useRef<{ userId: Id; orgRole: OrgRole } | null>(null)
  /** Refetches the snapshot: on a server resync, and after REST changes that are not ops. */
  const reloadSnapshot = useCallback(() => {
    const workspaceId = workspaceIdRef.current
    const viewer = sessionViewerRef.current
    if (!workspaceId || !viewer) return
    client.snapshot(workspaceId).then((fresh) => {
      lastSeqRef.current = fresh.seq
      setEntities(fromSnapshot(fresh, viewer))
    })
  }, [])
  const headShaRef = useRef('HEAD')
  const clientIdRef = useRef(localId('client'))
  const cancelledRef = useRef(false)
  const unsubscribeRef = useRef<(() => void) | null>(null)
  const bootGenRef = useRef(0)
  const treeGenRef = useRef(0)

  const reloadGitFile = useCallback((path: string) => {
    setGitFiles((prev) => ({ ...prev, [path]: { status: 'loading' } }))
    Promise.all([client.git.file(path), client.git.diff(path)])
      .then(([file, diff]) => {
        setGitFiles((prev) => ({
          ...prev,
          [path]: {
            status: 'ready',
            content: file.content,
            diff: diff.length ? diff.map((d) => ({ type: d.type, text: d.text })) : undefined,
          },
        }))
      })
      .catch((err) => {
        setGitFiles((prev) => ({
          ...prev,
          [path]: {
            status: 'error',
            message: err instanceof Error && err.message ? err.message : 'Could not load file',
          },
        }))
      })
  }, [])

  const reloadGitTree = useCallback(() => {
    const gen = ++treeGenRef.current
    setGitTreeState({ status: 'loading' })
    client.git
      .tree()
      .then((tree) => {
        if (cancelledRef.current || gen !== treeGenRef.current) return
        setGitTree(tree)
        setGitTreeState({ status: 'ready' })
      })
      .catch((err) => {
        if (cancelledRef.current || gen !== treeGenRef.current) return
        setGitTreeState({
          status: 'error',
          message: err instanceof Error && err.message ? err.message : 'Could not load files',
        })
      })
  }, [])

  // --- bootstrap: sign in, load the snapshot, subscribe, load the git tree --------------
  const startBoot = useCallback(() => {
    const gen = ++bootGenRef.current
    unsubscribeRef.current?.()
    unsubscribeRef.current = null
    setBoot({ status: 'loading' })

    void (async () => {
      try {
        const existing = await client.session()
        const session = existing ?? (await client.signIn('github'))
        if (cancelledRef.current || gen !== bootGenRef.current) return
        const workspaceId = session.workspaces[0]?.id
        if (!workspaceId) {
          setBoot({ status: 'error', message: joinedOrgRef.current ? JOINED_WITHOUT_WORKSPACE : NO_WORKSPACE })
          return
        }
        workspaceIdRef.current = workspaceId
        setCurrentUserId(session.user.id)
        const orgId = session.workspaces[0]?.orgId
        const viewer = { userId: session.user.id, orgRole: session.orgs.find((o) => o.id === orgId)?.role ?? 'guest' }
        sessionViewerRef.current = viewer

        const dto = await client.snapshot(workspaceId)
        if (cancelledRef.current || gen !== bootGenRef.current) return
        lastSeqRef.current = dto.seq
        setEntities(fromSnapshot(dto, viewer))

        unsubscribeRef.current = client.subscribe(workspaceId, {
          lastSeq: () => lastSeqRef.current,
          onOps: (ops) => {
            setEntities((prev) => applyOps(prev, ops))
            for (const op of ops) if (op.seq && op.seq > lastSeqRef.current) lastSeqRef.current = op.seq
          },
          onPresence: (entries) => {
            setPresence((prev) => {
              const next = { ...prev }
              for (const p of entries) next[p.actorId] = p
              return next
            })
          },
          // No UI surfaces typing yet (that is phase 5); the handler still has to exist to
          // satisfy the port.
          onTyping: () => {},
          onStatus: (status) => {
            setConnection(status)
          },
          onResync: reloadSnapshot,
        })

        reloadGitTree()
        client.git.head().then((sha) => {
          if (!cancelledRef.current && gen === bootGenRef.current) headShaRef.current = sha
        })
        setBoot({ status: 'ready' })
      } catch (err) {
        if (cancelledRef.current || gen !== bootGenRef.current) return
        setBoot({
          status: 'error',
          message: err instanceof Error && err.message ? err.message : 'Could not load workspace',
        })
      }
    })()
  }, [reloadGitTree])

  useEffect(() => {
    cancelledRef.current = false
    startBoot()
    return () => {
      cancelledRef.current = true
      unsubscribeRef.current?.()
    }
  }, [startBoot])

  // --- publish presence when what the user is looking at changes ------------------------
  useEffect(() => {
    const workspaceId = workspaceIdRef.current
    if (!workspaceId || !currentUserId) return
    client.publishPresence(workspaceId, {
      state: 'active',
      activity: activityLabel(ui.focus),
      currentTaskId: ui.taskId,
      filePath: ui.filePath,
    })
  }, [ui.focus, ui.taskId, ui.filePath, currentUserId])

  // --- keep the active/split chat tabs pointed at threads the viewer can still see -------
  const viewer = useMemo(
    () => (currentUserId ? viewerFor(entities, currentUserId) : null),
    [entities, currentUserId],
  )
  const visibleIds = useMemo(
    () => (viewer ? visibleChatIds(entities, viewer, new Set(ui.closedChatIds)) : []),
    [entities, viewer, ui.closedChatIds],
  )

  useEffect(() => {
    if (boot.status !== 'ready' || !currentUserId) return
    if (visibleIds.length === 0) {
      newChatTab()
      return
    }
    setUi((prev) => {
      const activeChatId = visibleIds.includes(prev.activeChatId ?? '') ? prev.activeChatId : visibleIds[0]
      const splitChatIds = prev.splitChatIds.filter((id) => visibleIds.includes(id))
      const nextSplit = splitChatIds.length > 0 ? splitChatIds : [activeChatId!]
      if (activeChatId === prev.activeChatId && nextSplit.join() === prev.splitChatIds.join()) return prev
      return { ...prev, activeChatId, splitChatIds: nextSplit }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boot.status, currentUserId, visibleIds.join('|')])

  // --- op plumbing -------------------------------------------------------------------------

  function author(): OpAuthor {
    return { actorId: currentUserId ?? '', actorKind: 'user', clientId: clientIdRef.current }
  }

  function mutate(ops: AnyOp[]) {
    const workspaceId = workspaceIdRef.current
    if (!workspaceId || ops.length === 0) return
    client.mutate(workspaceId, ops).catch((err) => {
      toast(err instanceof Error ? err.message : 'That did not go through')
    })
  }


  // --- derived, view-model data --------------------------------------------------------
  const workspace = useMemo(
    () => buildWorkspace(entities, presence, ui.presenceOverrides, { tree: gitTree, files: gitFiles }),
    [entities, presence, ui.presenceOverrides, gitTree, gitFiles],
  )
  // Built with a stable, empty draft map so this does not change when ComposerContext's
  // drafts change -- that is exactly what keeps `DomainContext` (and `useDomain()` callers
  // like Sidebar/Overview) from re-rendering on every keystroke in a composer.
  // `useWorkspace()` reattaches real drafts from ComposerContext for consumers that need
  // them (ChatTabs and other `useWorkspace()` callers). `Chat` and `ContextPanel` read
  // drafts via `useChatDraft` / `useAskDraft` instead.
  const chatsForDomain = useMemo(
    () => visibleIds.map((id) => buildChat(entities, id, EMPTY_DRAFTS)).filter((c): c is ChatSession => Boolean(c)),
    [visibleIds, entities],
  )
  const currentUser = useMemo(
    () => workspace.members.find((m) => m.id === currentUserId) ?? workspace.members[0],
    [workspace.members, currentUserId],
  )

  // --- navigation (UI-only) --------------------------------------------------------------
  // Stable identities on DomainContext so `domainValue` can list them as deps without going
  // stale (7.8). Same `useStableCallback` pattern as `dispatch`/`send`/`ask` from 7.6.

  const openView = useStableCallback((view: View) => {
    setUi((prev) => {
      const memberId = view === 'team' ? prev.memberId ?? currentUserId : prev.memberId
      let focus: Focus = { type: 'project' }
      if (view === 'team') focus = { type: 'member', id: memberId ?? currentUserId ?? '' }
      if (view === 'project' && prev.filePath) focus = { type: 'file', path: prev.filePath }
      if (view === 'chat') focus = { type: 'chat' }
      return {
        ...prev,
        view,
        taskId: view === 'tasks' ? null : prev.taskId,
        memberId,
        focus,
        paletteOpen: false,
        prompt: null,
      }
    })
  })

  const openTask = useStableCallback((id: string) => {
    setUi((prev) => ({ ...prev, view: 'tasks', taskId: id, focus: { type: 'task', id }, paletteOpen: false, prompt: null }))
  })

  const openFile = useStableCallback((path: string) => {
    setUi((prev) => ({ ...prev, view: 'project', filePath: path, focus: { type: 'file', path }, paletteOpen: false, prompt: null }))
    if (!gitFiles[path]) reloadGitFile(path)
  })

  const openMember = useStableCallback((id: string) => {
    setUi((prev) => ({ ...prev, view: 'team', memberId: id, focus: { type: 'member', id }, paletteOpen: false, prompt: null }))
  })

  const openPr = useStableCallback((number: number) => {
    const pr = Object.values(entities.pullRequests).find((p) => p.number === number)
    if (pr?.taskId) {
      setUi((prev) => ({ ...prev, view: 'tasks', taskId: pr.taskId!, focus: { type: 'pr', number }, paletteOpen: false, prompt: null }))
      return
    }
    setUi((prev) => ({ ...prev, focus: { type: 'pr', number }, paletteOpen: false }))
  })

  const toast = useStableCallback((text: string) => {
    setUi((prev) => ({ ...prev, toasts: [...prev.toasts, { id: nid(), text }].slice(-4), prompt: null, paletteOpen: false }))
  })

  useEffect(() => {
    if (ui.toasts.length === 0) return
    const last = ui.toasts[ui.toasts.length - 1]
    const id = window.setTimeout(() => setUi((prev) => ({ ...prev, toasts: prev.toasts.filter((t) => t.id !== last.id) })), 2400)
    return () => window.clearTimeout(id)
  }, [ui.toasts])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setUi((prev) => ({ ...prev, paletteOpen: !prev.paletteOpen }))
      }
      if (e.key === 'Escape') setUi((prev) => ({ ...prev, paletteOpen: false, prompt: null }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // --- messaging --------------------------------------------------------------------------

  function send(body: string) {
    if (ui.focus.type === 'chat' || ui.view === 'chat') {
      const sessionId = ui.activeChatId
      if (!sessionId) return
      mutate([makeOp(author(), 'message.create', localId('msg'), { threadId: sessionId, body })])
      composerApi.setAskDraft('')
      return
    }
    const threadId = resolveThreadId(ui, entities, presence)
    if (!threadId) return
    mutate([makeOp(author(), 'message.create', localId('msg'), { threadId, body })])
    composerApi.setAskDraft('')
  }

  function ask(body: string, agentId?: string) {
    const inChat = ui.focus.type === 'chat' || ui.view === 'chat'
    const threadId = inChat ? ui.activeChatId ?? undefined : resolveThreadId(ui, entities, presence)
    if (!threadId) return
    const targetAgent = resolveAgentId(agentId, ui, entities, presence)
    const ops: AnyOp[] = []
    if (targetAgent && !isParticipant(entities, threadId, targetAgent)) {
      ops.push(makeOp(author(), 'thread.participant.add', threadId, { actorId: targetAgent, actorKind: 'agent' }))
    }
    ops.push(makeOp(author(), 'message.create', localId('msg'), { threadId, body }))
    mutate(ops)
    composerApi.setAskDraft('')
    setUi((prev) => ({ ...prev, prompt: null }))
  }

  // --- generic dispatch for everything else ----------------------------------------------

  function newChatTab(agentId?: string) {
    const id = localId('thread')
    const chosenAgent = resolveAgentId(agentId, ui, entities, presence)
    mutate([
      makeOp(author(), 'thread.create', id, {
        kind: 'chat',
        visibility: 'private',
        agentId: chosenAgent,
        model: CHAT_MODELS[0],
        branch: entities.workspace.defaultBranch,
      }),
    ])
    setUi((prev) => ({
      ...prev,
      view: 'chat',
      focus: { type: 'chat' },
      activeChatId: id,
      splitChatIds: prev.splitChatIds.length > 1 ? prev.splitChatIds : [id],
    }))
  }

  function dispatch(action: Action) {
    switch (action.type) {
      case 'set-view':
        openView(action.view)
        return
      case 'open-task':
        openTask(action.id)
        return
      case 'close-task':
        setUi((prev) => ({ ...prev, view: 'tasks', taskId: null, focus: { type: 'project' } }))
        return
      case 'open-file':
        openFile(action.path)
        return
      case 'open-member':
        openMember(action.id)
        return
      case 'open-pr':
        openPr(action.number)
        return
      case 'set-filter':
        setUi((prev) => ({ ...prev, taskFilter: action.filter, taskId: null }))
        return
      case 'set-palette':
        setUi((prev) => ({ ...prev, paletteOpen: action.open, prompt: action.open ? null : prev.prompt }))
        return
      case 'set-prompt':
        setUi((prev) => ({ ...prev, prompt: action.prompt, paletteOpen: false }))
        return
      case 'set-ask':
        composerApi.setAskDraft(action.text)
        return
      case 'focus-composer':
        composerApi.bumpComposerFocus()
        setUi((prev) => ({ ...prev, prompt: null, paletteOpen: false }))
        return
      case 'toast':
        toast(action.text)
        return
      case 'dismiss-toast':
        setUi((prev) => ({ ...prev, toasts: prev.toasts.filter((t) => t.id !== action.id) }))
        return
      case 'send-message':
        send(action.body)
        return
      case 'ask-agent':
        ask(action.body, action.agentId)
        return
      case 'create-task': {
        const title = action.title.trim()
        if (!title) return
        const id = localId('task')
        mutate([makeOp(author(), 'task.create', id, { title, status: 'backlog' })])
        setUi((prev) => ({ ...prev, view: 'tasks', taskId: id, focus: { type: 'task', id }, prompt: null, paletteOpen: false }))
        return
      }
      case 'update-task': {
        const patch = { ...action.patch }
        if (patch.title !== undefined) {
          patch.title = patch.title.trim()
          if (!patch.title) return
        }
        mutate([makeOp(author(), 'task.update', action.taskId, patch)])
        return
      }
      case 'unassign':
        mutate([makeOp(author(), 'task.unassign', action.taskId, { actorId: action.memberId })])
        return
      case 'add-checklist-item': {
        const text = action.text.trim()
        if (!text) return
        const position = (entities.checklistByTask[action.taskId] ?? []).length
        mutate([makeOp(author(), 'checklist.add', localId('item'), { taskId: action.taskId, text, position })])
        return
      }
      case 'update-checklist-item': {
        const patch = { ...action.patch }
        if (patch.text !== undefined) {
          patch.text = patch.text.trim()
          if (!patch.text) return
        }
        mutate([makeOp(author(), 'checklist.update', action.itemId, patch)])
        return
      }
      case 'remove-checklist-item':
        mutate([makeOp(author(), 'checklist.remove', action.itemId, {})])
        return
      case 'move-checklist-item': {
        const ids = [...(entities.checklistByTask[action.taskId] ?? [])]
        const from = ids.indexOf(action.itemId)
        if (from < 0 || from === action.toIndex) return
        ids.splice(from, 1)
        ids.splice(action.toIndex, 0, action.itemId)
        const moved = ids
          .map((id, position) => ({ id, position }))
          .filter(({ id, position }) => entities.checklistItems[id]?.position !== position)
        mutate(moved.map(({ id, position }) => makeOp(author(), 'checklist.update', id, { position })))
        return
      }
      case 'assign': {
        const actorKind = entities.agents[action.memberId] ? 'agent' : 'user'
        mutate([makeOp(author(), 'task.assign', action.taskId, { actorId: action.memberId, actorKind })])
        setUi((prev) => ({ ...prev, prompt: null, view: 'tasks', taskId: action.taskId, focus: { type: 'task', id: action.taskId } }))
        return
      }
      case 'set-status':
        mutate([makeOp(author(), 'task.update', action.taskId, { status: action.status })])
        return
      case 'start-agent': {
        const taskId =
          action.taskId ??
          ui.taskId ??
          Object.values(entities.tasks).find((t) => t.status === 'in_progress')?.id
        if (taskId) {
          mutate([makeOp(author(), 'task.assign', taskId, { actorId: action.agentId, actorKind: 'agent' })])
        }
        setUi((prev) => ({ ...prev, prompt: null, view: 'team', memberId: action.agentId, focus: { type: 'member', id: action.agentId } }))
        return
      }
      case 'review-file':
        openFile(action.path)
        return
      case 'accept-file':
        mutate([
          makeOp(author(), 'review.decide', localId('rev'), {
            filePath: action.path,
            commitSha: headShaRef.current,
            decision: 'accepted',
          }),
        ])
        return
      case 'reject-file':
        mutate([
          makeOp(author(), 'review.decide', localId('rev'), {
            filePath: action.path,
            commitSha: headShaRef.current,
            decision: 'rejected',
          }),
        ])
        return
      case 'set-chat-draft':
        composerApi.setChatDraft(action.sessionId, action.text)
        return
      case 'set-chat-model':
        mutate([makeOp(author(), 'thread.config.update', action.sessionId, { model: action.model })])
        return
      case 'set-chat-branch':
        mutate([makeOp(author(), 'thread.config.update', action.sessionId, { branch: action.branch })])
        return
      case 'set-chat-agent': {
        const ops: AnyOp[] = []
        if (!isParticipant(entities, action.sessionId, action.agentId)) {
          ops.push(makeOp(author(), 'thread.participant.add', action.sessionId, { actorId: action.agentId, actorKind: 'agent' }))
        }
        ops.push(makeOp(author(), 'thread.config.update', action.sessionId, { agentId: action.agentId }))
        mutate(ops)
        return
      }
      case 'attach-chat':
        mutate([makeOp(author(), 'thread.context.add', action.sessionId, { kind: action.kind, value: action.value })])
        return
      case 'detach-chat':
        mutate([makeOp(author(), 'thread.context.remove', action.sessionId, { kind: action.kind, value: action.value })])
        return
      case 'new-chat-tab':
        newChatTab(action.agentId)
        return
      case 'select-chat-tab': {
        if (!visibleIds.includes(action.id)) return
        setUi((prev) => {
          const inSplit = prev.splitChatIds.includes(action.id)
          const splitChatIds =
            prev.splitChatIds.length <= 1
              ? [action.id]
              : inSplit
                ? prev.splitChatIds
                : prev.splitChatIds.map((id, i) => (id === prev.activeChatId || i === 0 ? action.id : id))
          return { ...prev, activeChatId: action.id, splitChatIds: [...new Set(splitChatIds)] }
        })
        return
      }
      case 'close-chat-tab': {
        const owner = (entities.participantsByThread[action.id] ?? []).find((p) => p.role === 'owner')
        if (!owner || owner.actorId !== currentUserId) return
        setUi((prev) => ({ ...prev, closedChatIds: [...prev.closedChatIds, action.id] }))
        return
      }
      case 'split-right': {
        if (ui.splitChatIds.length >= MAX_SPLITS) {
          toast('Split is limited to 5 agents')
          return
        }
        const unused = visibleIds.find((id) => !ui.splitChatIds.includes(id))
        if (unused) {
          setUi((prev) => ({ ...prev, activeChatId: unused, splitChatIds: [...prev.splitChatIds, unused], view: 'chat', focus: { type: 'chat' } }))
        } else {
          newChatTab()
        }
        return
      }
      case 'unsplit-pane': {
        setUi((prev) => {
          const splitChatIds = prev.splitChatIds.filter((id) => id !== action.id)
          const next = splitChatIds.length > 0 ? splitChatIds : [prev.activeChatId ?? action.id]
          return { ...prev, splitChatIds: next, activeChatId: next.includes(prev.activeChatId ?? '') ? prev.activeChatId : next[0] }
        })
        return
      }
    }
  }

  // `dispatch`/`send`/`ask` and the navigation helpers read `ui`/`entities` through the
  // `useStableCallback` ref, so `domainValue` can list the identities as deps without
  // going stale or re-including `ui` wholesale.
  const stableDispatch = useStableCallback(dispatch)
  const stableSend = useStableCallback(send)
  const stableAsk = useStableCallback(ask)

  const domainValue = useMemo<Domain | null>(() => {
    if (boot.status !== 'ready' || !currentUserId || !currentUser) return null
    return {
      workspace,
      view: ui.view,
      currentUserId,
      currentUser,
      canViewAllChats: entities.org.licenseKind === 'enterprise',
      orgId: entities.org.id,
      orgRole: viewer?.orgRole ?? 'guest',
      reloadSnapshot,
      chats: chatsForDomain,
      connection,
      dispatch: stableDispatch,
      openView,
      openTask,
      openFile,
      openMember,
      openPr,
      toast,
      send: stableSend,
      ask: stableAsk,
      gitTree: gitTreeState,
      reloadGitTree,
      gitFiles,
      reloadGitFile,
    }
  }, [
    boot.status,
    currentUserId,
    currentUser,
    workspace,
    ui.view,
    entities.org.licenseKind,
    entities.org.id,
    viewer?.orgRole,
    reloadSnapshot,
    chatsForDomain,
    connection,
    gitTreeState,
    reloadGitTree,
    gitFiles,
    reloadGitFile,
    stableDispatch,
    stableSend,
    stableAsk,
    openView,
    openTask,
    openFile,
    openMember,
    openPr,
    toast,
  ])

  const uiValue = useMemo<Ui | null>(() => {
    // Gate on `currentUserId` (stable) rather than the `currentUser` object -- that object
    // is rebuilt whenever `workspace.members` changes, including every presence tick.
    // Composer hosts (`Chat`, `ContextPanel`) subscribe only to UiContext, so this memo
    // must stay referentially stable across presence or those hosts would recreate the
    // slotted composer elements.
    if (boot.status !== 'ready' || !currentUserId || !currentUser) return null
    return {
      taskId: ui.taskId,
      filePath: ui.filePath,
      memberId: ui.memberId,
      focus: ui.focus,
      taskFilter: ui.taskFilter,
      paletteOpen: ui.paletteOpen,
      prompt: ui.prompt,
      toasts: ui.toasts,
      activeChatId: ui.activeChatId,
      splitChatIds: ui.splitChatIds,
      dispatch: stableDispatch,
      send: stableSend,
      ask: stableAsk,
    }
  }, [boot.status, currentUserId, Boolean(currentUser), ui, stableDispatch, stableSend, stableAsk])

  if (!domainValue || !uiValue) {
    const screen: Exclude<LoadState, { status: 'ready' }> =
      boot.status === 'error' ? boot : { status: 'loading' }
    const joinWithInvitation = async (token: string) => {
      try {
        await client.acceptInvitation(token)
        joinedOrgRef.current = true
      } catch (err) {
        setBoot({ status: 'error', message: err instanceof Error ? err.message : 'The invitation did not work' })
        return
      }
      startBoot()
    }
    return (
      <BootScreen
        state={screen}
        onRetry={startBoot}
        onJoin={screen.status === 'error' && screen.message === NO_WORKSPACE ? joinWithInvitation : undefined}
      />
    )
  }

  return (
    <DomainCtx.Provider value={domainValue}>
      <UiCtx.Provider value={uiValue}>
        <ComposerCtx.Provider value={composerApi}>{children}</ComposerCtx.Provider>
      </UiCtx.Provider>
    </DomainCtx.Provider>
  )
}

function activityLabel(focus: Focus): string {
  if (focus.type === 'task') return 'Looking at a task'
  if (focus.type === 'file') return `Viewing ${focus.path.split('/').pop()}`
  if (focus.type === 'member') return 'Viewing a teammate'
  if (focus.type === 'pr') return `Viewing PR #${focus.number}`
  if (focus.type === 'chat') return 'In chat'
  return 'Viewing the project'
}

/** Domain-only subscription: does not re-render on chat draft edits. Use for components
 * that never need `focus`/`taskId`/drafts/palette/toasts (currently `Sidebar`, `Overview`). */
export function useDomain(): Domain {
  const ctx = useContext(DomainCtx)
  if (!ctx) throw new Error('useDomain outside provider')
  return ctx
}

export function useUi(): Ui {
  const ctx = useContext(UiCtx)
  if (!ctx) throw new Error('useUi outside provider')
  return ctx
}

/** Domain + UI merged: the full `Store` shape remaining `useWorkspace()` callers still read.
 * Reattaches real chat drafts from ComposerContext onto `Domain.chats` (built with an empty
 * draft map, see `chatsForDomain`) so `ChatTabs` and overlays keep seeing live drafts.
 * `App` no longer uses this merge (7.8); it calls `useDomain()` + `useUi()` only. */
export function useWorkspace(): Store {
  const domain = useDomain()
  const ui = useUi()
  const composer = useComposer()
  const chats = useMemo(
    () => domain.chats.map((c) => ({ ...c, draft: composer.chatDrafts[c.id] ?? c.draft })),
    [domain.chats, composer.chatDrafts],
  )
  return {
    ...domain,
    taskId: ui.taskId,
    filePath: ui.filePath,
    memberId: ui.memberId,
    focus: ui.focus,
    taskFilter: ui.taskFilter,
    paletteOpen: ui.paletteOpen,
    prompt: ui.prompt,
    askDraft: composer.askDraft,
    toasts: ui.toasts,
    composerFocus: composer.composerFocus,
    splitChatIds: ui.splitChatIds,
    chats,
    activeChatId: ui.activeChatId ?? chats[0]?.id ?? '',
  }
}

function taskById(ws: Workspace, id: string) {
  return ws.tasks.find((t) => t.id === id)
}

function memberById(ws: Workspace, id: string) {
  return ws.members.find((m) => m.id === id)
}

export function messagesFor(state: Pick<Store, 'focus' | 'workspace' | 'view' | 'chats' | 'activeChatId'>) {
  const { focus, workspace, view, chats, activeChatId } = state
  if (focus.type === 'chat' || view === 'chat') {
    return chats.find((c) => c.id === activeChatId)?.messages ?? []
  }
  if (focus.type === 'task') {
    return taskById(workspace, focus.id)?.conversation ?? []
  }
  if (focus.type === 'pr') {
    const pr = workspace.pullRequests.find((p) => p.number === focus.number)
    if (pr?.taskId) return taskById(workspace, pr.taskId)?.conversation ?? []
  }
  if (focus.type === 'member') {
    const member = memberById(workspace, focus.id)
    if (member?.currentTaskId) {
      return taskById(workspace, member.currentTaskId)?.conversation ?? workspace.projectThread
    }
  }
  if (focus.type === 'file') {
    const task = workspace.tasks.find((t) => t.files.includes(focus.path))
    if (task) return task.conversation
  }
  return workspace.projectThread
}

export function focusTitle(state: Pick<Store, 'focus' | 'workspace'>): string {
  const { focus, workspace } = state
  if (focus.type === 'task') return taskById(workspace, focus.id)?.title ?? 'Task'
  if (focus.type === 'file') return focus.path.split('/').pop() ?? focus.path
  if (focus.type === 'member') {
    const member = memberById(workspace, focus.id)
    return member ? member.name : 'Teammate'
  }
  if (focus.type === 'pr') return `PR #${focus.number}`
  if (focus.type === 'chat') return 'New Chat'
  return workspace.name
}

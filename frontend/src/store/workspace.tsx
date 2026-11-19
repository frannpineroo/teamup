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
import { BootScreen } from '../shared/components/BootScreen'
import { client } from '../client'
import { ComposerCtx, createComposerApi, useComposerFocus, type ComposerApi } from './composer'
import { errorCode, type ConnectionStatus, type GitChange, type GitFileNode, type WorkspaceFolder } from '../client/types'
import { applyOps } from '../domain/apply'
import { localId, makeOp, nowIso, type AnyOp, type OpAuthor } from '../domain/ops'
import { fromSnapshot } from '../domain/snapshot'
import { emptyEntities, LABEL_COLORS, type Entities, type Id, type Label, type LabelColor, type MessageAnchor, type OrgRole, type Presence, type TaskPriority } from '../domain/types'
import { viewerFor } from '../domain/visibility'
import { mentionsUser } from '../lib/mentions'
import { nid } from '../lib/names'
import { useShortcuts } from '../lib/shortcuts'
import { loadRecentTasks, noteRecentTask } from '../lib/recentTasks'
import { DEFAULT_QUERY, loadTaskQuery, saveTaskQuery, type TaskQuery } from '../lib/taskQuery'
import {
  buildChannels,
  buildChat,
  buildUnread,
  generalThreadId,
  createWorkspaceBuilder,
  directThreadId,
  taskThreadId,
  visibleChatIds,
  type GitFileCache,
  type WorkspaceIndex,
} from './selectors'
import type { LoadState } from './status'
import type { PresenceWorktree } from '../domain/types'
import { alerts, useAlertPendingOpen } from './alerts'
import { assignments, assignsToMe } from './assignments'
import { activeWorktree, liveTaskTabs, useTerminal } from './terminal'
import { resetWorktreesStore, useWorktrees, worktrees } from './worktrees'
import { presenceWorktrees } from '../lib/worktrees'
import { createTypingApi, TYPING_THROTTLE_MS, TypingCtx } from './typing'
import { workingTarget } from './working'
import type {
  Channel,
  ChatSession,
  Focus,
  Member,
  PromptKind,
  SettingsSection,
  TaskStatus,
  Toast,
  UnreadIndex,
  Unread,
  View,
  Workspace,
} from '../types'

/** This device's link to a clone of the workspace's repository (Project gates on it). */
export type FolderState =
  | { status: 'loading' }
  | { status: 'ready'; folder: WorkspaceFolder }
  | { status: 'error'; message: string }

type Action =
  | { type: 'set-view'; view: View }
  | { type: 'open-task'; id: string }
  | { type: 'close-task' }
  | { type: 'open-file'; path: string }
  | { type: 'open-member'; id: string }
  | { type: 'open-pr'; number: number }
  | { type: 'set-task-query'; patch: Partial<TaskQuery> }
  | { type: 'set-palette'; open: boolean }
  | { type: 'set-finder'; open: boolean }
  | { type: 'set-settings-section'; section: SettingsSection }
  | { type: 'set-prompt'; prompt: PromptKind | null; status?: TaskStatus }
  | { type: 'focus-composer' }
  | { type: 'toast'; text: string }
  | { type: 'dismiss-toast'; id: string }
  | {
      type: 'create-task'
      title: string
      description?: string
      status?: TaskStatus
      assigneeIds?: string[]
      checklist?: string[]
      priority?: TaskPriority
      dueDate?: string
      /** Label names: existing ones are reused (ignoring case), new ones are created. */
      labels?: string[]
    }
  | { type: 'set-priority'; taskId: string; priority: TaskPriority }
  | { type: 'set-due'; taskId: string; dueDate: string | null }
  | { type: 'add-label'; taskId: string; name: string }
  | { type: 'remove-label'; taskId: string; labelId: string }
  | { type: 'create-label'; name: string }
  | { type: 'update-label'; labelId: string; patch: { name?: string; color?: LabelColor } }
  | { type: 'delete-label'; labelId: string }
  | { type: 'update-task'; taskId: string; patch: { title?: string; description?: string; branch?: string | null } }
  | { type: 'assign'; taskId: string; memberId: string }
  | { type: 'claim-task'; taskId: string }
  | { type: 'unassign'; taskId: string; memberId: string }
  | { type: 'add-checklist-item'; taskId: string; text: string }
  | { type: 'update-checklist-item'; itemId: string; patch: { text?: string; done?: boolean } }
  | { type: 'remove-checklist-item'; itemId: string }
  | { type: 'move-checklist-item'; taskId: string; itemId: string; toIndex: number }
  | { type: 'set-status'; taskId: string; status: TaskStatus }
  | { type: 'start-agent'; agentId: string; taskId?: string }
  | { type: 'set-chat-draft'; sessionId: string; text: string }
  | { type: 'send-task-message'; taskId: string; body: string; anchor?: MessageAnchor }
  | { type: 'create-pr'; taskId: string; title: string; branch: string; base: string; headSha: string; draft: boolean }
  | { type: 'update-pr'; prId: string; patch: { title?: string; state?: 'open' | 'draft' | 'closed' } }
  | { type: 'mark-merged'; prId: string; detected?: boolean }
  | { type: 'decide-review'; prId: string; decision: 'accepted' | 'rejected'; commitSha: string; note?: string }
  | { type: 'send-direct'; memberId: string; body: string }
  | { type: 'edit-message'; messageId: string; body: string }
  | { type: 'open-channel'; id: string }
  | { type: 'send-message'; threadId: string; body: string }
  | { type: 'create-group'; title: string; memberIds: string[] }
  | { type: 'rename-group'; threadId: string; title: string }
  | { type: 'add-group-member'; threadId: string; memberId: string }
  | { type: 'remove-group-member'; threadId: string; memberId: string }
  | { type: 'transfer-group'; threadId: string; memberId: string }
  | { type: 'delete-group'; threadId: string }
  | { type: 'mark-read'; threadIds: string[] }
  | { type: 'typing'; threadId: string }

/** Stable action-dispatch identity handed to composer children (`DirectComposer`) so they can mutate drafts/send messages without pulling in `useDomain()`
 * (which would tie them to every Domain change, including presence). */
export type Dispatch = (action: Action) => void

export const NO_WORKSPACE = 'No project available'
const NO_HIDDEN: ReadonlySet<Id> = new Set()

/** UI-only state: navigation, drafts, ephemeral chrome. None of this is in `entities.md` —
 * it lives on this device only and is never synced. Everything that IS shared data (tasks,
 * messages, presence...) comes from `entities`/`presence` below, sourced from the
 * `WorkspaceClient`. */
type UiState = {
  view: View
  taskId: string | null
  filePath: string | null
  memberId: string | null
  channelId: string | null
  prId: string | null
  prTarget: MessageAnchor | null
  focus: Focus
  taskQuery: TaskQuery
  settingsSection: SettingsSection
  paletteOpen: boolean
  finderOpen: boolean
  prompt: PromptKind | null
  /** The status Create task opens with (the + of a board column or tree group). */
  newTaskStatus: TaskStatus
  toasts: Toast[]
}

const initialUi: UiState = {
  view: 'terminal',
  taskId: null,
  filePath: null,
  memberId: null,
  channelId: null,
  prId: null,
  prTarget: null,
  focus: { type: 'project' },
  taskQuery: DEFAULT_QUERY,
  settingsSection: 'account',
  paletteOpen: false,
  finderOpen: false,
  prompt: null,
  newTaskStatus: 'backlog',
  toasts: [],
}

type Store = {
  workspace: Workspace
  /** O(1) id lookups over `workspace` (members, tasks, PRs); use instead of `.find` per row. */
  index: WorkspaceIndex
  view: View
  taskId: string | null
  filePath: string | null
  memberId: string | null
  channelId: string | null
  prId: string | null
  prTarget: MessageAnchor | null
  focus: Focus
  taskQuery: TaskQuery
  settingsSection: SettingsSection
  paletteOpen: boolean
  finderOpen: boolean
  prompt: PromptKind | null
  newTaskStatus: TaskStatus
  toasts: Toast[]
  composerFocus: number
  currentUserId: Id
  chats: ChatSession[]
  /** General first, then the viewer's groups. */
  channels: Channel[]
  openChannel: (id: string) => void
  /** Unread messages per conversation, per teammate (1:1) and in total. */
  taskUnread: Record<string, Unread>
  recentTaskIds: string[]
  unread: UnreadIndex
  currentUser: Member
  canViewAllChats: boolean
  dispatch: (action: Action) => void
  openView: (view: View) => void
  openTask: (id: string) => void
  openFile: (path: string) => void
  closeFile: () => void
  openMember: (id: string) => void
  openPr: (n: number, target?: MessageAnchor) => void
  toast: (text: string) => void
  gitTree: LoadState
  reloadGitTree: () => void
  gitFolder: FolderState
  gitChanges: GitChange[]
  reloadGit: () => void
  pickFolder: () => Promise<string>
  linkFolder: (path: string) => Promise<void>
  cloneRepo: (url: string, parentDir: string) => Promise<void>
  gitFiles: GitFileCache
  /** The worktree path the bridge has already selected; the Finder lists files only once it matches the selected worktree. */
  gitContextReady: string
  reloadGitFile: (path: string) => void
  connection: ConnectionStatus
  orgId: Id
  orgRole: OrgRole
  /** The viewer's role in this project (workspace membership), from the session. */
  workspaceRole: OrgRole
  /** Bumps on every server resync: memberships and roles may have changed. */
  membershipVersion: number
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
  | 'workspaceRole'
  | 'membershipVersion'
  | 'reloadSnapshot'
  | 'workspace'
  | 'index'
  | 'view'
  | 'currentUserId'
  | 'currentUser'
  | 'canViewAllChats'
  | 'chats'
  | 'channels'
  | 'openChannel'
  | 'unread'
  | 'taskUnread'
  | 'recentTaskIds'
  | 'connection'
  | 'dispatch'
  | 'openView'
  | 'openTask'
  | 'openFile'
  | 'closeFile'
  | 'openMember'
  | 'openPr'
  | 'toast'
  | 'gitTree'
  | 'gitFolder'
  | 'gitChanges'
  | 'reloadGit'
  | 'pickFolder'
  | 'linkFolder'
  | 'cloneRepo'
  | 'reloadGitTree'
  | 'gitFiles'
  | 'gitContextReady'
  | 'reloadGitFile'
>

/** UI-only chrome: navigation target details and ephemeral toasts. Drafts live in
 * ComposerContext (7.7). `App` reads this via `useUi()` and does not subscribe to drafts. */
type Ui = Pick<
  Store,
  | 'taskId'
  | 'filePath'
  | 'memberId'
  | 'channelId'
  | 'prId'
  | 'prTarget'
  | 'focus'
  | 'taskQuery'
  | 'settingsSection'
  | 'paletteOpen'
  | 'finderOpen'
  | 'prompt'
  | 'newTaskStatus'
  | 'toasts'
  | 'dispatch'
>

const DomainCtx = createContext<Domain | null>(null)
const UiCtx = createContext<Ui | null>(null)

/** A stable function identity that always calls the *latest* `fn` passed in on the most
 * recent render. `dispatch`/`send`/`ask` read `ui`/`entities` directly (not only through
 * `setUi`'s functional updater) and, between them, touch nearly every field of `ui` -- there
 * is no small, correct dependency list for `DomainContext`'s memo that would keep them fresh
 * without re-including `ui` wholesale (defeating the point of splitting `DomainContext` from
 * `UiContext`). Routing calls through a ref sidesteps that: the identity handed to consumers
 * never changes, but it always invokes whichever closure was created on the most recent
 * render, so it is never actually stale. */
function useStableCallback<Args extends unknown[], R>(fn: (...args: Args) => R): (...args: Args) => R {
  const ref = useRef(fn)
  ref.current = fn
  return useCallback((...args: Args) => ref.current(...args), [])
}

/** One project's state. Without `workspaceId` it opens the session's first project (tests).
 * `onLost` runs when the project is gone or no longer accessible. */
export function WorkspaceProvider({
  children,
  workspaceId: wantedId,
  onLost,
}: {
  children: ReactNode
  workspaceId?: string
  onLost?: () => void
}) {
  const onLostRef = useRef(onLost)
  onLostRef.current = onLost
  const [workspaceRole, setWorkspaceRole] = useState<OrgRole>('guest')
  const [membershipVersion, setMembershipVersion] = useState(0)
  const [recentTaskIds, setRecentTaskIds] = useState<string[]>(() => loadRecentTasks(wantedId ?? ''))
  const [entities, setEntities] = useState<Entities>(emptyEntities)
  /** Labels this device created whose op has not come back yet: ops apply only on the echo,
   * so without these a second use of a new name before then would create it again. A
   * snapshot (load or resync) clears them. */
  const pendingLabelsRef = useRef<Label[]>([])
  const [presence, setPresence] = useState<Record<Id, Presence>>({})
  const [currentUserId, setCurrentUserId] = useState<Id | null>(null)
  const [boot, setBoot] = useState<LoadState>({ status: 'loading' })
  const [gitTree, setGitTree] = useState<GitFileNode | null>(null)
  const [gitTreeState, setGitTreeState] = useState<LoadState>({ status: 'loading' })
  const [gitFiles, setGitFiles] = useState<GitFileCache>({})
  const [gitContextReady, setGitContextReady] = useState('')
  const [connection, setConnection] = useState<ConnectionStatus>('connecting')
  const [ui, setUi] = useState<UiState>(() => ({ ...initialUi, taskQuery: loadTaskQuery() }))
  const [gitFolder, setGitFolder] = useState<FolderState>({ status: 'loading' })
  const [gitChanges, setGitChanges] = useState<GitChange[]>([])
  // reloadGitFile needs to know which paths are deleted without changing identity.
  const gitChangesRef = useRef<GitChange[]>([])
  gitChangesRef.current = gitChanges
  // Read by reloadGit, whose identity must not change with every navigation.
  const filePathRef = useRef<string | null>(null)
  filePathRef.current = ui.filePath
  const [composerApi] = useState<ComposerApi>(() => createComposerApi())
  const [typingApi] = useState(() => createTypingApi())
  // Last `typing` frame sent per thread, for the 3 s throttle.
  const lastTypingRef = useRef(new Map<string, number>())

  const workspaceIdRef = useRef<Id | null>(null)
  const lastSeqRef = useRef(0)
  // Who the snapshot is normalized for; set at boot from the session.
  const sessionViewerRef = useRef<{ userId: Id; orgRole: OrgRole } | null>(null)
  /** Refetches the snapshot: on a server resync, and after REST changes that are not ops. */
  const reloadSnapshot = useCallback(() => {
    const workspaceId = workspaceIdRef.current
    const viewer = sessionViewerRef.current
    if (!workspaceId || !viewer) return
    client.snapshot(workspaceId).then(
      (fresh) => {
        lastSeqRef.current = fresh.seq
        pendingLabelsRef.current = []
        setEntities(fromSnapshot(fresh, viewer))
      },
      (err) => {
        // Removed from the project, or it was deleted, while it was open.
        const code = errorCode(err)
        if ((code === 'forbidden' || code === 'not_found') && onLostRef.current) onLostRef.current()
      },
    )
  }, [])
  const clientIdRef = useRef(localId('client'))
  // One-to-one chats this device created that the server has not echoed back yet, by
  // teammate. `mutate` does not apply ops locally, so without this every message sent
  // before the echo (or while offline) would create another thread.
  const pendingDirectRef = useRef<Record<Id, Id>>({})
  // Reads sent and not yet echoed, as `threadId@lastReadAt`, so a re-render does not resend.
  const pendingReadRef = useRef(new Set<string>())
  const cancelledRef = useRef(false)
  const unsubscribeRef = useRef<(() => void) | null>(null)
  const bootGenRef = useRef(0)
  const treeGenRef = useRef(0)
  // Per path: which request is the current one. An older one that resolves late is ignored
  // (the bridge call itself cannot be aborted), and `inflightFiles` lets `openFile` skip a path
  // that is already loading.
  const fileGenRef = useRef(new Map<string, number>())
  const inflightFiles = useRef(new Set<string>())

  const reloadGitFile = useCallback((path: string, changes?: GitChange[]) => {
    // A file already on screen stays there while it refreshes (focus reloads).
    setGitFiles((prev) => (prev[path]?.status === 'ready' ? prev : { ...prev, [path]: { status: 'loading' } }))
    // A file deleted since HEAD is not on disk: only its diff can be read.
    const deleted = (changes ?? gitChangesRef.current).some((c) => c.path === path && c.kind === 'deleted')
    const gen = (fileGenRef.current.get(path) ?? 0) + 1
    fileGenRef.current.set(path, gen)
    inflightFiles.current.add(path)
    Promise.all([deleted ? null : client.git.file(path), client.git.diff(path)])
      .then(([file, diff]) => {
        if (fileGenRef.current.get(path) !== gen) return
        inflightFiles.current.delete(path)
        setGitFiles((prev) => ({
          ...prev,
          [path]: {
            status: 'ready',
            content: file?.content ?? '',
            diff: diff.length ? diff.map((d) => ({ type: d.type, text: d.text })) : undefined,
            deleted,
          },
        }))
      })
      .catch((err) => {
        if (fileGenRef.current.get(path) !== gen) return
        inflightFiles.current.delete(path)
        setGitFiles((prev) => ({
          ...prev,
          [path]: {
            status: 'error',
            message: err instanceof Error && err.message ? err.message : 'Could not load file',
          },
        }))
      })
  }, [])

  const markMissing = useCallback(() => {
    setGitFolder((prev) =>
      prev.status === 'ready' ? { status: 'ready', folder: { ...prev.folder, state: 'missing', branch: '' } } : prev,
    )
  }, [])

  const reloadGitTree = useCallback(() => {
    const gen = ++treeGenRef.current
    // A tree already on screen stays there (with its open folders) while it refreshes.
    setGitTreeState((prev) => (prev.status === 'ready' ? prev : { status: 'loading' }))
    client.git
      .tree()
      .then((tree) => {
        if (cancelledRef.current || gen !== treeGenRef.current) return
        setGitTree(tree)
        setGitTreeState({ status: 'ready' })
      })
      .catch((err) => {
        if (cancelledRef.current || gen !== treeGenRef.current) return
        if (errorCode(err) === 'not_linked') {
          markMissing()
          return
        }
        setGitTreeState({
          status: 'error',
          message: err instanceof Error && err.message ? err.message : 'Could not load files',
        })
      })
  }, [markMissing])

  // Reads overlap, and the git context may change between them: only the latest counts.
  const statusGenRef = useRef(0)
  const reloadGitStatus = useCallback((): Promise<GitChange[]> => {
    const gen = ++statusGenRef.current
    return client.git
      .status()
      .then((s) => s.changes ?? [])
      .catch(() => [])
      .then((changes) => {
        if (!cancelledRef.current && gen === statusGenRef.current) setGitChanges(changes)
        return changes
      })
  }, [])

  const folderGenRef = useRef(0)
  const reloadGit = useCallback(() => {
    const gen = ++folderGenRef.current
    client.git
      .folder()
      .then((folder) => {
        if (cancelledRef.current || gen !== folderGenRef.current) return
        setGitFolder({ status: 'ready', folder })
        if (folder.state !== 'linked') return
        reloadGitTree()
        // The open file reloads with the fresh status: it may have been deleted meanwhile.
        void reloadGitStatus().then((changes) => {
          if (filePathRef.current && !cancelledRef.current) reloadGitFile(filePathRef.current, changes)
        })
      })
      .catch((err) => {
        if (cancelledRef.current || gen !== folderGenRef.current) return
        setGitFolder({
          status: 'error',
          message: err instanceof Error && err.message ? err.message : 'Could not read the linked folder',
        })
      })
  }, [reloadGitTree, reloadGitStatus, reloadGitFile])

  // --- bootstrap: sign in, load the snapshot, subscribe, load the git tree --------------
  const startBoot = useCallback(() => {
    const gen = ++bootGenRef.current
    unsubscribeRef.current?.()
    unsubscribeRef.current = null
    setBoot({ status: 'loading' })

    void (async () => {
      try {
        // SessionProvider shows the sign-in screen; a project only boots under a session.
        const session = await client.session()
        if (cancelledRef.current || gen !== bootGenRef.current) return
        if (!session) {
          setBoot({ status: 'error', message: 'Signed out' })
          return
        }
        const meta = wantedId ? session.workspaces.find((w) => w.id === wantedId) : session.workspaces[0]
        if (!meta) {
          if (onLostRef.current) onLostRef.current()
          else setBoot({ status: 'error', message: NO_WORKSPACE })
          return
        }
        const workspaceId = meta.id
        workspaceIdRef.current = workspaceId
        setCurrentUserId(session.user.id)
        setWorkspaceRole(meta.role)
        const orgId = meta.orgId
        const viewer = { userId: session.user.id, orgRole: session.orgs.find((o) => o.id === orgId)?.role ?? 'guest' }
        sessionViewerRef.current = viewer

        const dto = await client.snapshot(workspaceId)
        if (cancelledRef.current || gen !== bootGenRef.current) return
        lastSeqRef.current = dto.seq
        pendingLabelsRef.current = []
        setEntities(fromSnapshot(dto, viewer))

        unsubscribeRef.current = client.subscribe(workspaceId, {
          lastSeq: () => lastSeqRef.current,
          onOps: (ops) => {
            // A message from someone ends their "is typing" at once.
            for (const op of ops) {
              if (op.op === 'message.create') typingApi.clear((op.payload as { threadId: string }).threadId, op.actorId)
            }
            setEntities((prev) => applyOps(prev, ops))
            // The minute's check would find it too; this is only so the alert comes now.
            if (ops.some((op) => assignsToMe(op, session.user.id))) client.assignments.check()
            for (const op of ops) if (op.seq && op.seq > lastSeqRef.current) lastSeqRef.current = op.seq
          },
          // Each frame is the server's whole, already swept list (shared/api.md): an actor
          // missing from it has expired, so the frame replaces what we had.
          onPresence: (entries) => {
            setPresence(Object.fromEntries(entries.map((p) => [p.actorId, p])))
          },
          onTyping: (threadId, actorId) => typingApi.note(threadId, actorId),
          onStatus: (status) => {
            setConnection(status)
          },
          onResync: () => {
            reloadSnapshot()
            // Roles live in the session, not the snapshot.
            client
              .session()
              .then((s) => {
                const role = s?.workspaces.find((w) => w.id === workspaceId)?.role
                if (role) setWorkspaceRole(role)
              })
              .catch(() => {})
            setMembershipVersion((v) => v + 1)
          },
          onRevoked: () => onLostRef.current?.(),
        })

        reloadGit()
        void worktrees.reload()
        setBoot({ status: 'ready' })
      } catch (err) {
        if (cancelledRef.current || gen !== bootGenRef.current) return
        const code = errorCode(err)
        if ((code === 'forbidden' || code === 'not_found') && onLostRef.current) {
          onLostRef.current()
          return
        }
        setBoot({
          status: 'error',
          message: err instanceof Error && err.message ? err.message : 'Could not load project',
        })
      }
    })()
  }, [reloadGit, wantedId])

  useEffect(() => {
    cancelledRef.current = false
    startBoot()
    return () => {
      cancelledRef.current = true
      unsubscribeRef.current?.()
      resetWorktreesStore()
    }
  }, [startBoot])

  // --- the linked clone changes outside teamup: reload when the window comes back -------
  useEffect(() => {
    if (boot.status !== 'ready') return
    const onFocus = () => {
      reloadGit()
      void worktrees.reload()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [boot.status, reloadGit])

  // --- the git context is the selected worktree --------------------------------
  // One select at a time, ending on the latest: Wails runs calls concurrently, and a slower
  // earlier one would leave Git on another selected worktree. A folder that cannot be selected
  // falls back to the clone. Nothing read from the previous worktree stays.
  const gitContext = useTerminal(activeWorktree)
  const gitContextRef = useRef('')
  const selectingRef = useRef(false)
  useEffect(() => {
    if (gitContext === gitContextRef.current) return
    gitContextRef.current = gitContext
    if (selectingRef.current) return
    selectingRef.current = true
    void (async () => {
      let applied: string | null = null
      while (applied !== gitContextRef.current) {
        applied = gitContextRef.current
        await client.worktrees.select(workspaceIdRef.current ?? wantedId ?? '', applied).catch(() => client.worktrees.select(workspaceIdRef.current ?? wantedId ?? '', '').catch(() => {}))
      }
      selectingRef.current = false
      if (cancelledRef.current) return
      setGitContextReady(applied)
      inflightFiles.current.clear()
      fileGenRef.current.clear()
      setGitFiles({})
      reloadGit()
    })()
  }, [gitContext, reloadGit, wantedId])

  // --- publish presence when what the user is looking at, or works on, changes -----------
  // A live terminal tab opened for a task means working on it; otherwise presence follows
  // the view.
  const taskTabs = useTerminal(liveTaskTabs)
  const working = useMemo(() => workingTarget(taskTabs, entities.tasks), [taskTabs, entities.tasks])
  const workingTaskId = working?.taskId
  const workingActivity = working?.activity
  const myWorktrees = useWorktrees()
  const terminalTabs = useTerminal((s) => s.tabs)
  const agentStates = useTerminal((s) => s.agentStates)
  // A string, so the effect below runs when the list changes, not on every new array.
  const worktreesKey = JSON.stringify(presenceWorktrees(myWorktrees, terminalTabs, agentStates))
  useEffect(() => {
    const workspaceId = workspaceIdRef.current
    if (!workspaceId || !currentUserId) return
    const worktrees = JSON.parse(worktreesKey) as PresenceWorktree[]
    client.publishPresence(
      workspaceId,
      workingTaskId
        ? { state: 'working', activity: workingActivity ?? '', currentTaskId: workingTaskId, filePath: ui.filePath, worktrees }
        : { state: 'active', activity: activityLabel(ui.focus), currentTaskId: ui.taskId, filePath: ui.filePath, worktrees },
    )
  }, [ui.focus, ui.taskId, ui.filePath, currentUserId, workingTaskId, workingActivity, worktreesKey])

  // --- chats the viewer can see (Team shows the one-to-one conversation) -----------------
  const viewer = useMemo(
    () => (currentUserId ? viewerFor(entities, currentUserId) : null),
    [entities, currentUserId],
  )
  const visibleIds = useMemo(
    () => (viewer ? visibleChatIds(entities, viewer, NO_HIDDEN) : []),
    [entities, viewer],
  )

  // --- op plumbing -------------------------------------------------------------------------

  function author(): OpAuthor {
    return { actorId: currentUserId ?? '', actorKind: 'user', clientId: clientIdRef.current }
  }

  /** The label to use for `raw`: an existing one (same name ignoring case) or a new one, with
   * the ops that create it. Blank names give nothing. `pending` holds labels created earlier
   * in the same batch. */
  function resolveLabel(raw: string, pending: Label[]): { id: Id; ops: AnyOp[] } | null {
    const name = raw.trim()
    if (!name) return null
    const sent = pendingLabelsRef.current.filter((l) => !entities.labels[l.id])
    const known = [...entities.labelOrder.map((id) => entities.labels[id]), ...sent, ...pending]
    const found = known.find((l) => l.name.toLowerCase() === name.toLowerCase())
    if (found) return { id: found.id, ops: [] }
    const id = localId('label')
    const color = LABEL_COLORS[known.length % LABEL_COLORS.length]
    const label: Label = { id, workspaceId: entities.workspace.id, name, color, createdBy: currentUserId ?? '', createdAt: nowIso() }
    pending.push(label)
    pendingLabelsRef.current = [...sent, label]
    return { id, ops: [makeOp(author(), 'label.create', id, { name, color })] }
  }

  /** A task's thread comes to life with its first message; the id is fixed so every device
   * creates the same one. */
  function taskThreadOps(taskId: Id): AnyOp[] {
    const threadId = taskThreadId(taskId)
    if (entities.threads[threadId]) return []
    return [makeOp(author(), 'thread.create', threadId, { kind: 'task', subjectId: taskId, visibility: 'team' })]
  }

  function mutate(ops: AnyOp[]) {
    const workspaceId = workspaceIdRef.current
    if (!workspaceId || ops.length === 0) return
    client.mutate(workspaceId, ops).catch((err) => {
      toast(err instanceof Error ? err.message : 'That did not go through')
    })
  }


  // --- derived, view-model data --------------------------------------------------------
  const buildWorkspaceRef = useRef(createWorkspaceBuilder())
  const { workspace, index } = useMemo(
    () => buildWorkspaceRef.current(entities, presence, { tree: gitTree, files: gitFiles }),
    [entities, presence, gitTree, gitFiles],
  )
  useEffect(() => { setRecentTaskIds(loadRecentTasks(workspace.id)) }, [workspace.id])
  // Drafts are not part of a chat: composers read them via `useChatDraft`, so a keystroke
  // never changes `DomainContext` (and never re-renders `useDomain()` callers).
  const chatsForDomain = useMemo(
    () => visibleIds.map((id) => buildChat(entities, id, currentUserId ?? '')).filter((c): c is ChatSession => Boolean(c)),
    [visibleIds, entities, currentUserId],
  )
  const channels = useMemo(() => (viewer ? buildChannels(entities, viewer) : []), [entities, viewer])
  const conversationIds = useMemo(
    () => [...channels.map((c) => c.id), ...visibleIds.filter((id) => !channels.some((c) => c.id === id))],
    [channels, visibleIds],
  )
  const unread = useMemo(
    () => buildUnread(entities, conversationIds, currentUserId ?? '', mentionsUser),
    // Messages and reads only: presence and UI changes never recount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entities.messages, entities.messageIdsByThread, entities.readsByThread, entities.participantsByThread, conversationIds, currentUserId],
  )
  const taskUnread = useMemo(() => {
    const taskThreads = workspace.tasks.map(task => taskThreadId(task.id)).filter(id => Boolean(entities.threads[id]))
    const byThread = buildUnread(entities, taskThreads, currentUserId ?? '', mentionsUser).byThread
    return Object.fromEntries(workspace.tasks.flatMap(task => {
      const unread = byThread[taskThreadId(task.id)]
      return unread ? [[task.id, unread]] : []
    })) as Record<string, Unread>
  }, [workspace.tasks, entities.threads, entities.messages, entities.messageIdsByThread, entities.readsByThread, entities.participantsByThread, currentUserId])
  const currentUser = useMemo(
    () => workspace.members.find((m) => m.id === currentUserId) ?? workspace.members[0],
    [workspace.members, currentUserId],
  )

  // --- navigation (UI-only) --------------------------------------------------------------
  // Stable identities on DomainContext so `domainValue` can list them as deps without going
  // stale (7.8). Same `useStableCallback` pattern as `dispatch`/`send`/`ask` from 7.6.

  const openView = useStableCallback((view: View) => {
    // Team with nothing picked opens General, when the project has one.
    const general = generalThreadId(entities.workspace.id)
    const hasGeneral = Boolean(entities.threads[general])
    setUi((prev) => {
      const channelId = view === 'team' && !prev.channelId && !prev.memberId && hasGeneral ? general : prev.channelId
      const onChannel = view === 'team' && channelId !== null
      const memberId = view === 'team' ? (onChannel ? null : prev.memberId ?? currentUserId) : prev.memberId
      let focus: Focus = { type: 'project' }
      if (view === 'team') {
        focus = onChannel ? { type: 'channel', id: channelId! } : { type: 'member', id: memberId ?? currentUserId ?? '' }
      }
      return {
        ...prev,
        view,
        filePath: null,
        taskId: view === 'tasks' ? null : prev.taskId,
        channelId,
        memberId,
        focus,
        paletteOpen: false,
        prompt: null,
      }
    })
  })

  const openTask = useStableCallback((id: string) => {
    if (!index.tasksById.has(id)) return
    setRecentTaskIds(noteRecentTask(workspace.id, id))
    setUi((prev) => ({ ...prev, view: 'tasks', taskId: id, filePath: null, focus: { type: 'task', id }, paletteOpen: false, prompt: null }))
  })

  // --- assignments: what is on screen, and the task an alert asked to open ----------------
  const tasksRef = useRef(index.tasksById)
  tasksRef.current = index.tasksById
  const taskOnScreen = ui.view === 'tasks' && !ui.filePath ? ui.taskId : null
  useEffect(() => {
    assignments.setPlace({ workspaceId: workspace.id, taskId: taskOnScreen, task: (id) => tasksRef.current.get(id) })
    return () => assignments.setPlace(null)
  }, [workspace.id, taskOnScreen])
  const pendingOpen = useAlertPendingOpen()
  useEffect(() => {
    if (pendingOpen?.workspaceId !== workspace.id || !index.tasksById.has(pendingOpen.taskId)) return
    openTask(pendingOpen.taskId)
    alerts.clearPendingOpen()
  }, [pendingOpen, workspace.id, index, openTask])

  const openFile = useStableCallback((path: string) => {
    setUi((prev) => ({ ...prev, filePath: path, focus: { type: 'file', path }, paletteOpen: false, prompt: null }))
    if (!gitFiles[path] && !inflightFiles.current.has(path)) reloadGitFile(path)
  })

  /** Closes the file shown in the center; the view underneath comes back. */
  const closeFile = useStableCallback(() => {
    setUi((prev) => ({ ...prev, filePath: null, focus: focusUnder(prev) }))
  })

  const openMember = useStableCallback((id: string) => {
    setUi((prev) => ({ ...prev, view: 'team', memberId: id, channelId: null, filePath: null, focus: { type: 'member', id }, paletteOpen: false, prompt: null }))
  })

  const openChannel = useStableCallback((id: string) => {
    setUi((prev) => ({ ...prev, view: 'team', channelId: id, memberId: null, filePath: null, focus: { type: 'channel', id }, paletteOpen: false, prompt: null }))
  })

  const openPr = useStableCallback((number: number, target?: MessageAnchor) => {
    const pr = Object.values(entities.pullRequests).find((p) => p.number === number)
    if (!pr) return
    setUi((prev) => ({ ...prev, view: 'reviews', prId: pr.id, prTarget: target ?? null, filePath: null, focus: { type: 'pr', number }, paletteOpen: false, prompt: null }))
  })

  // --- linking this workspace to a clone (Project's link screen) --------------------------
  const applyFolder = (folder: WorkspaceFolder) => {
    setGitFolder({ status: 'ready', folder })
    setGitFiles({})
    setGitTreeState({ status: 'loading' })
    void worktrees.reload()
    if (folder.state !== 'linked') return
    reloadGitTree()
    void reloadGitStatus()
  }
  const pickFolder = useStableCallback(() => client.git.pickFolder())
  const linkFolder = useStableCallback(async (path: string) => applyFolder(await client.git.link(path)))
  const cloneRepo = useStableCallback(async (url: string, parentDir: string) =>
    applyFolder(await client.git.clone(url, parentDir)),
  )

  const toast = useStableCallback((text: string) => {
    setUi((prev) => ({ ...prev, toasts: [...prev.toasts, { id: nid(), text }].slice(-4), prompt: null, paletteOpen: false }))
  })

  useEffect(() => {
    if (ui.toasts.length === 0) return
    const last = ui.toasts[ui.toasts.length - 1]
    const id = window.setTimeout(() => setUi((prev) => ({ ...prev, toasts: prev.toasts.filter((t) => t.id !== last.id) })), 2400)
    return () => window.clearTimeout(id)
  }, [ui.toasts])

  useShortcuts((shortcut) => {
    if (shortcut.id === 'search') setUi((prev) => ({ ...prev, finderOpen: !prev.finderOpen, paletteOpen: false, prompt: null }))
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setUi((prev) => ({ ...prev, paletteOpen: !prev.paletteOpen, finderOpen: false }))
      }
      if (e.key === 'Escape') setUi((prev) => ({ ...prev, paletteOpen: false, finderOpen: false, prompt: null }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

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
      case 'set-task-query':
        setUi((prev) => {
          const taskQuery = { ...prev.taskQuery, ...action.patch }
          saveTaskQuery(taskQuery)
          return { ...prev, taskQuery }
        })
        return
      case 'set-settings-section':
        setUi((prev) => ({ ...prev, settingsSection: action.section }))
        return
      case 'set-palette':
        setUi((prev) => ({ ...prev, paletteOpen: action.open, finderOpen: action.open ? false : prev.finderOpen, prompt: action.open ? null : prev.prompt }))
        return
      case 'set-finder':
        setUi((prev) => ({ ...prev, finderOpen: action.open, paletteOpen: action.open ? false : prev.paletteOpen, prompt: action.open ? null : prev.prompt }))
        return
      case 'set-prompt':
        setUi((prev) => ({ ...prev, prompt: action.prompt, paletteOpen: false, newTaskStatus: action.status ?? 'backlog' }))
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
      case 'create-task': {
        const title = action.title.trim()
        if (!title) return
        const id = localId('task')
        const description = action.description?.trim()
        const pending: Label[] = []
        const resolved = (action.labels ?? []).map((n) => resolveLabel(n, pending)).filter((l): l is NonNullable<typeof l> => l !== null)
        const labelIds = [...new Set(resolved.map((l) => l.id))]
        const ops: AnyOp[] = [
          ...resolved.flatMap((l) => l.ops),
          makeOp(author(), 'task.create', id, {
            title,
            ...(description ? { description } : {}),
            status: action.status ?? 'backlog',
            ...(action.assigneeIds?.length ? { assigneeIds: action.assigneeIds } : {}),
            ...(action.priority && action.priority !== 'none' ? { priority: action.priority } : {}),
            ...(action.dueDate ? { dueDate: action.dueDate } : {}),
            ...(labelIds.length ? { labelIds } : {}),
          }),
        ]
        const items = (action.checklist ?? []).map((t) => t.trim()).filter(Boolean)
        items.forEach((text, position) => ops.push(makeOp(author(), 'checklist.add', localId('item'), { taskId: id, text, position })))
        mutate(ops)
        setUi((prev) => ({ ...prev, view: 'tasks', taskId: id, filePath: null, focus: { type: 'task', id }, prompt: null, paletteOpen: false }))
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
      // Starting a task takes it: I am assigned and it leaves the backlog, for the whole team to
      // see. Unlike `assign` it stays where it is.
      case 'claim-task': {
        const task = index.tasksById.get(action.taskId)
        if (!task || !currentUserId) return
        const ops: AnyOp[] = []
        if (!task.participantIds.includes(currentUserId)) {
          ops.push(makeOp(author(), 'task.assign', action.taskId, { actorId: currentUserId, actorKind: 'user' }))
        }
        if (task.status === 'backlog') ops.push(makeOp(author(), 'task.update', action.taskId, { status: 'in_progress' }))
        if (ops.length > 0) mutate(ops)
        return
      }
      case 'set-status':
        mutate([makeOp(author(), 'task.update', action.taskId, { status: action.status })])
        return
      case 'set-priority':
        mutate([makeOp(author(), 'task.update', action.taskId, { priority: action.priority })])
        return
      case 'set-due':
        mutate([makeOp(author(), 'task.update', action.taskId, { dueDate: action.dueDate ?? '' })])
        return
      case 'add-label': {
        const label = resolveLabel(action.name, [])
        if (!label) return
        if ((entities.labelsByTask[action.taskId] ?? []).includes(label.id)) return
        mutate([...label.ops, makeOp(author(), 'task.label.add', action.taskId, { labelId: label.id })])
        return
      }
      case 'remove-label':
        mutate([makeOp(author(), 'task.label.remove', action.taskId, { labelId: action.labelId })])
        return
      case 'create-label': {
        const label = resolveLabel(action.name, [])
        if (label?.ops.length) mutate(label.ops)
        return
      }
      case 'update-label': {
        const name = action.patch.name?.trim()
        const patch = { ...(name ? { name } : {}), ...(action.patch.color ? { color: action.patch.color } : {}) }
        if (Object.keys(patch).length) mutate([makeOp(author(), 'label.update', action.labelId, patch)])
        return
      }
      case 'delete-label':
        mutate([makeOp(author(), 'label.delete', action.labelId, {})])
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
      case 'send-task-message': {
        const body = action.body.trim()
        if (!body) return
        mutate([
          ...taskThreadOps(action.taskId),
          makeOp(author(), 'message.create', localId('msg'), { threadId: taskThreadId(action.taskId), body, ...(action.anchor ? { anchor: action.anchor } : {}) }),
        ])
        return
      }
      case 'create-pr': {
        const title = action.title.trim()
        if (!title) return
        const ops: AnyOp[] = [
          makeOp(author(), 'pr.create', localId('pr'), { taskId: action.taskId, title, branch: action.branch, base: action.base, headSha: action.headSha, ...(action.draft ? { draft: true } : {}) }),
        ]
        if (entities.tasks[action.taskId]?.status !== 'review') ops.push(makeOp(author(), 'task.update', action.taskId, { status: 'review' }))
        mutate(ops)
        const id = ops[0].entityId
        const number = Object.values(entities.pullRequests).reduce((max, p) => Math.max(max, p.number), 0) + 1
        setUi((prev) => ({ ...prev, view: 'reviews', prId: id, prTarget: null, filePath: null, focus: { type: 'pr', number }, prompt: null }))
        return
      }
      case 'update-pr':
        mutate([makeOp(author(), 'pr.update', action.prId, action.patch)])
        return
      case 'mark-merged': {
        const pr = entities.pullRequests[action.prId]
        if (!pr || (pr.state !== 'open' && pr.state !== 'draft')) return
        // Detection runs on every device that fetches: fixed ids make the second batch a replay.
        const fixed = (op: AnyOp, id: string): AnyOp => (action.detected ? { ...op, id } : op)
        const ops: AnyOp[] = [fixed(makeOp(author(), 'pr.update', pr.id, { state: 'merged' }), `pr-merged-${pr.id}`)]
        const task = pr.taskId ? entities.tasks[pr.taskId] : undefined
        if (task && task.status !== 'completed') {
          ops.push(fixed(makeOp(author(), 'task.update', task.id, { status: 'completed' }), `pr-merged-${pr.id}-task`))
        }
        mutate(ops)
        return
      }
      case 'decide-review': {
        const pr = entities.pullRequests[action.prId]
        if (!pr?.taskId) return
        const note = action.note?.trim() ?? ''
        if (action.decision === 'rejected' && !note) return
        mutate([
          makeOp(author(), 'review.decide', localId('rev'), { prId: pr.id, commitSha: action.commitSha, decision: action.decision, ...(note ? { note } : {}) }),
          ...taskThreadOps(pr.taskId),
          makeOp(author(), 'message.create', localId('msg'), {
            threadId: taskThreadId(pr.taskId),
            body: action.decision === 'accepted' ? 'Approved' : `Requested changes: ${note}`,
          }),
        ])
        return
      }
      case 'set-chat-draft':
        composerApi.setChatDraft(action.sessionId, action.text)
        return
      case 'send-direct': {
        const body = action.body.trim()
        if (!body || !currentUserId || action.memberId === currentUserId) return
        const ops: AnyOp[] = []
        let threadId = directThreadId(entities, currentUserId, action.memberId) ?? pendingDirectRef.current[action.memberId]
        if (!threadId) {
          threadId = localId('thread')
          pendingDirectRef.current[action.memberId] = threadId
          ops.push(makeOp(author(), 'thread.create', threadId, { kind: 'chat', visibility: 'private', participantIds: [action.memberId] }))
        }
        ops.push(makeOp(author(), 'message.create', localId('msg'), { threadId, body }))
        mutate(ops)
        composerApi.setChatDraft(action.memberId, '')
        return
      }
      case 'open-channel':
        openChannel(action.id)
        return
      case 'send-message': {
        const body = action.body.trim()
        if (!body) return
        mutate([makeOp(author(), 'message.create', localId('msg'), { threadId: action.threadId, body })])
        composerApi.setChatDraft(action.threadId, '')
        return
      }
      case 'create-group': {
        const title = action.title.trim()
        if (!title || !currentUserId) return
        const threadId = localId('thread')
        const participantIds = action.memberIds.filter((id) => id !== currentUserId && entities.users[id])
        mutate([makeOp(author(), 'thread.create', threadId, { kind: 'chat', title, visibility: 'private', participantIds })])
        openChannel(threadId)
        return
      }
      case 'rename-group': {
        const title = action.title.trim()
        if (!title) return
        mutate([makeOp(author(), 'thread.update', action.threadId, { title })])
        return
      }
      case 'add-group-member':
        mutate([makeOp(author(), 'thread.participant.add', action.threadId, { actorId: action.memberId, actorKind: 'user' })])
        return
      case 'remove-group-member': {
        mutate([makeOp(author(), 'thread.participant.remove', action.threadId, { actorId: action.memberId })])
        if (action.memberId === currentUserId) openChannel(generalThreadId(entities.workspace.id))
        return
      }
      case 'transfer-group':
        mutate([makeOp(author(), 'thread.transfer', action.threadId, { actorId: action.memberId })])
        return
      case 'delete-group':
        mutate([makeOp(author(), 'thread.delete', action.threadId, {})])
        openChannel(generalThreadId(entities.workspace.id))
        return
      case 'typing': {
        const workspaceId = workspaceIdRef.current
        if (!workspaceId) return
        const now = Date.now()
        if (now - (lastTypingRef.current.get(action.threadId) ?? 0) < TYPING_THROTTLE_MS) return
        lastTypingRef.current.set(action.threadId, now)
        client.typing(workspaceId, action.threadId)
        return
      }
      case 'mark-read': {
        if (!currentUserId) return
        const ops: AnyOp[] = []
        for (const threadId of action.threadIds) {
          const ids = entities.messageIdsByThread[threadId] ?? []
          const last = ids.length ? entities.messages[ids[ids.length - 1]]?.createdAt : undefined
          const read = (entities.readsByThread[threadId] ?? []).find((r) => r.userId === currentUserId)?.lastReadAt ?? ''
          const key = `${threadId}@${last}`
          if (last && Date.parse(last) > (Date.parse(read) || 0) && !pendingReadRef.current.has(key)) {
            pendingReadRef.current.add(key)
            ops.push(makeOp(author(), 'thread.read', threadId, { lastReadAt: last }))
          }
        }
        if (ops.length) mutate(ops)
        return
      }
      case 'edit-message': {
        const body = action.body.trim()
        if (!body) return
        mutate([makeOp(author(), 'message.update', action.messageId, { body })])
        return
      }
    }
  }

  // `dispatch`/`send`/`ask` and the navigation helpers read `ui`/`entities` through the
  // `useStableCallback` ref, so `domainValue` can list the identities as deps without
  // going stale or re-including `ui` wholesale.
  const stableDispatch = useStableCallback(dispatch)

  const domainValue = useMemo<Domain | null>(() => {
    if (boot.status !== 'ready' || !currentUserId || !currentUser) return null
    return {
      workspace,
      index,
      view: ui.view,
      currentUserId,
      currentUser,
      canViewAllChats: entities.org.licenseKind === 'enterprise',
      orgId: entities.org.id,
      orgRole: viewer?.orgRole ?? 'guest',
      workspaceRole,
      membershipVersion,
      reloadSnapshot,
      chats: chatsForDomain,
      channels,
      openChannel,
      unread,
      taskUnread,
      recentTaskIds,
      connection,
      dispatch: stableDispatch,
      openView,
      openTask,
      openFile,
      closeFile,
      openMember,
      openPr,
      toast,
      gitTree: gitTreeState,
      reloadGitTree,
      gitFolder,
      gitChanges,
      reloadGit,
      pickFolder,
      linkFolder,
      cloneRepo,
      gitFiles,
      gitContextReady,
      reloadGitFile,
    }
  }, [
    boot.status,
    currentUserId,
    currentUser,
    workspace,
    index,
    ui.view,
    entities.org.licenseKind,
    entities.org.id,
    viewer?.orgRole,
    workspaceRole,
    membershipVersion,
    reloadSnapshot,
    chatsForDomain,
    channels,
    openChannel,
    unread,
    taskUnread,
    recentTaskIds,
    connection,
    gitTreeState,
    reloadGitTree,
    gitFolder,
    gitChanges,
    reloadGit,
    pickFolder,
    linkFolder,
    cloneRepo,
    gitFiles,
    gitContextReady,
    reloadGitFile,
    stableDispatch,
    openView,
    openTask,
    openFile,
    closeFile,
    openMember,
    openPr,
    toast,
  ])

  const uiValue = useMemo<Ui | null>(() => {
    // Gate on `currentUserId` (stable) rather than the `currentUser` object -- that object
    // is rebuilt whenever `workspace.members` changes, including every presence tick.
    // Composer hosts (`Conversation`, `ChannelPanel`) subscribe only to UiContext, so this memo
    // must stay referentially stable across presence or those hosts would recreate the
    // slotted composer elements.
    if (boot.status !== 'ready' || !currentUserId || !currentUser) return null
    return {
      taskId: ui.taskId,
      filePath: ui.filePath,
      memberId: ui.memberId,
      channelId: ui.channelId,
      prId: ui.prId,
      prTarget: ui.prTarget,
      focus: ui.focus,
      taskQuery: ui.taskQuery,
      settingsSection: ui.settingsSection,
      paletteOpen: ui.paletteOpen,
      finderOpen: ui.finderOpen,
      prompt: ui.prompt,
      newTaskStatus: ui.newTaskStatus,
      toasts: ui.toasts,
      dispatch: stableDispatch,
    }
  }, [boot.status, currentUserId, Boolean(currentUser), ui, stableDispatch])

  if (!domainValue || !uiValue) {
    const screen: Exclude<LoadState, { status: 'ready' }> =
      boot.status === 'error' ? boot : { status: 'loading' }
    return (
      <BootScreen
        state={screen}
        onRetry={startBoot}
      />
    )
  }

  return (
    <DomainCtx.Provider value={domainValue}>
      <UiCtx.Provider value={uiValue}>
        <ComposerCtx.Provider value={composerApi}>
          <TypingCtx.Provider value={typingApi}>{children}</TypingCtx.Provider>
        </ComposerCtx.Provider>
      </UiCtx.Provider>
    </DomainCtx.Provider>
  )
}

/** The focus of the view under a closing file. */
function focusUnder(ui: UiState): Focus {
  if (ui.view === 'tasks' && ui.taskId) return { type: 'task', id: ui.taskId }
  if (ui.view === 'team' && ui.channelId) return { type: 'channel', id: ui.channelId }
  if (ui.view === 'team' && ui.memberId) return { type: 'member', id: ui.memberId }
  return { type: 'project' }
}

function activityLabel(focus: Focus): string {
  if (focus.type === 'task') return 'Looking at a task'
  if (focus.type === 'file') return `Viewing ${focus.path.split('/').pop()}`
  if (focus.type === 'member') return 'Viewing a teammate'
  if (focus.type === 'pr') return `Viewing PR #${focus.number}`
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
 * `App` no longer uses this merge (7.8); it calls `useDomain()` + `useUi()` only. */
export function useWorkspace(): Store {
  const domain = useDomain()
  const ui = useUi()
  return {
    ...domain,
    taskId: ui.taskId,
    filePath: ui.filePath,
    memberId: ui.memberId,
    channelId: ui.channelId,
    prId: ui.prId,
    prTarget: ui.prTarget,
    focus: ui.focus,
    taskQuery: ui.taskQuery,
    settingsSection: ui.settingsSection,
    paletteOpen: ui.paletteOpen,
    finderOpen: ui.finderOpen,
    prompt: ui.prompt,
    newTaskStatus: ui.newTaskStatus,
    toasts: ui.toasts,
    composerFocus: useComposerFocus(),
  }
}

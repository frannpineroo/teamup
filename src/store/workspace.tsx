import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type Dispatch,
  type ReactNode,
} from 'react'
import { CURRENT_USER_ID, liveTicks, seedChats, workspaceSeed } from '../data/workspace'
import { displayName, nid, nowIso } from '../lib/names'
import { canSeeChat, canViewAllChats, visibleChats } from '../lib/privacy'
import type {
  ChatSession,
  Focus,
  Member,
  MemberState,
  Message,
  PromptKind,
  Task,
  TaskStatus,
  Toast,
  View,
  Workspace,
} from '../types'

type State = {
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
  tick: number
  composerFocus: number
  currentUserId: string
  chats: ChatSession[]
  activeChatId: string
  splitChatIds: string[]
}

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
  | { type: 'create-task'; title: string; assigneeId?: string }
  | { type: 'assign'; taskId: string; memberId: string }
  | { type: 'set-status'; taskId: string; status: TaskStatus }
  | { type: 'start-agent'; agentId: string; taskId?: string }
  | { type: 'agent-state'; agentId: string; state: MemberState; activity: string }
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
  | { type: 'clear-chat'; sessionId: string }
  | { type: 'split-right' }
  | { type: 'unsplit-pane'; id: string }
  | { type: 'live-tick' }
  | { type: 'switch-user'; id: string }
  | { type: 'toggle-license' }

export const CHAT_MODELS = ['Claude Sonnet', 'Claude Opus', 'Codex', 'Gemini 2.5 Pro']
export const CHAT_BRANCHES = ['feat/mp-webhooks', 'refactor/payment-service', 'review/auth-timeout', 'main']
export const CHAT_MCPS = ['GitHub', 'Linear', 'Slack', 'Mercado Pago']
const MAX_SPLITS = 5

function freshChat(ownerId: string, agentId = 'payments'): ChatSession {
  return {
    id: nid(),
    title: 'New Chat',
    agentId,
    model: 'Claude Sonnet',
    branch: 'feat/mp-webhooks',
    draft: '',
    messages: [],
    files: [],
    mcps: [],
    ownerId,
    watcherIds: [],
  }
}

function withVisibleChats(state: State): State {
  const mine = visibleChats(state.chats, state.currentUserId, state.workspace.license)
  if (mine.length === 0) {
    const chat = freshChat(state.currentUserId)
    return {
      ...state,
      chats: [...state.chats, chat],
      activeChatId: chat.id,
      splitChatIds: [chat.id],
    }
  }
  const activeChatId = mine.some((c) => c.id === state.activeChatId) ? state.activeChatId : mine[0].id
  const splitChatIds = state.splitChatIds.filter((id) => mine.some((c) => c.id === id))
  return {
    ...state,
    activeChatId,
    splitChatIds: splitChatIds.length > 0 ? splitChatIds : [activeChatId],
  }
}

const initial: State = {
  workspace: structuredClone(workspaceSeed),
  view: 'overview',
  taskId: null,
  filePath: null,
  memberId: null,
  focus: { type: 'project' },
  taskFilter: 'all',
  paletteOpen: false,
  prompt: null,
  askDraft: '',
  toasts: [],
  tick: 0,
  composerFocus: 0,
  currentUserId: CURRENT_USER_ID,
  chats: seedChats(),
  activeChatId: 'chat-webhook',
  splitChatIds: ['chat-webhook'],
}

function unique(ids: string[]): string[] {
  return [...new Set(ids)]
}

function titleFrom(body: string): string {
  const text = body.trim()
  return text.length > 28 ? `${text.slice(0, 28)}…` : text || 'New Chat'
}

function pushChatMessage(chats: ChatSession[], sessionId: string, message: Message): ChatSession[] {
  return chats.map((c) => (c.id === sessionId ? { ...c, messages: [...c.messages, message] } : c))
}

function pushEvent(ws: Workspace, actorId: string, text: string, extra?: { taskId?: string; file?: string }) {
  ws.events = [
    { id: nid(), at: nowIso(), actorId, text, taskId: extra?.taskId, file: extra?.file },
    ...ws.events,
  ].slice(0, 40)
}

function memberById(ws: Workspace, id: string): Member | undefined {
  return ws.members.find((m) => m.id === id)
}

function taskById(ws: Workspace, id: string): Task | undefined {
  return ws.tasks.find((t) => t.id === id)
}

function actorName(state: State): string {
  return memberById(state.workspace, state.currentUserId)?.name ?? 'Someone'
}

function replyFor(focus: Focus, ws: Workspace, agent: Member, question = ''): string {
  const q = question.toLowerCase()
  if (q.includes('retry') || q.includes('idempot')) {
    return 'Retries belong next to processPayment, not only in the queue. Mercado Pago can time out after creating the charge — that’s why I’m adding idempotencyKey. I found three retry handlers already; I can leave webhook-local retries or fold them together.'
  }
  if (q.includes('test') || q.includes('qa')) {
    return 'QA is waiting on a signed Mercado Pago fixture. The replay case is running; “fails closed on bad secret” is red. I can write the timeout-after-create test next.'
  }
  if (q.includes('auth') || q.includes('token')) {
    return 'Gemini flagged issuePaymentToken() — it returns the same token on retry. That’s only safe if the charge was not created. Worth pairing with the webhook idempotency work before changing it.'
  }
  if (q.includes('248') || q.includes('refactor') || q.includes('pr')) {
    return 'PR #248 is Sofía’s transport split. Francisco asked to keep PaymentError for one release; she left a compat export. Review is on the write path, not the types.'
  }
  if (focus.type === 'file') {
    const file = ws.fileContents[focus.path]
    if (file?.agentNote && file.agentNote.agentId === agent.id) {
      return file.agentNote.text
    }
    return `I’m looking at ${focus.path.split('/').pop()}. The current change is the idempotency path — I can walk the diff or keep going.`
  }
  if (focus.type === 'task') {
    const task = taskById(ws, focus.id)
    if (task?.id === 'task-webhook') {
      return 'Three retry handlers already exist. I can keep webhook-local retries or fold them into the queue — your call.'
    }
    if (task) {
      return `On “${task.title}”: next is ${task.remaining[0] ?? 'review'}. I can take that now.`
    }
  }
  if (focus.type === 'member') {
    return `${agent.activity}. ${agent.notes?.[0] ?? 'I can keep working from here.'}`
  }
  const task = agent.currentTaskId ? taskById(ws, agent.currentTaskId) : undefined
  if (task) {
    return `I’m on “${task.title}” in ${ws.name}. ${agent.notes?.[0] ?? agent.activity}. Ask about a file or a change and I’ll stay on that.`
  }
  return `In ${ws.name} I’m watching the Mercado Pago webhook and the payment write path. Ask about a task or a file and I’ll stay on that.`
}

function threadOf(state: State): { kind: 'project' | 'task' | 'file' | 'member' | 'chat'; id?: string } {
  const { focus } = state
  if (focus.type === 'chat' || state.view === 'chat') return { kind: 'chat' }
  if (focus.type === 'task') return { kind: 'task', id: focus.id }
  if (focus.type === 'file') return { kind: 'file', id: focus.path }
  if (focus.type === 'member') return { kind: 'member', id: focus.id }
  if (focus.type === 'pr') {
    const pr = state.workspace.pullRequests.find((p) => p.number === focus.number)
    if (pr?.taskId) return { kind: 'task', id: pr.taskId }
  }
  return { kind: 'project' }
}

function appendMessage(state: State, message: Message) {
  const thread = threadOf(state)
  const ws = state.workspace
  if (thread.kind === 'task' && thread.id) {
    const task = taskById(ws, thread.id)
    if (task) task.conversation = [...task.conversation, message]
    return
  }
  if (thread.kind === 'file' && thread.id) {
    const file = ws.fileContents[thread.id]
    if (file) {
      file.activity = [...file.activity, `${message.body.slice(0, 72)}`]
    }
    const related = Object.values(ws.tasks).find((t) => t.files.includes(thread.id!))
    if (related) related.conversation = [...related.conversation, message]
    else ws.projectThread = [...ws.projectThread, message]
    return
  }
  if (thread.kind === 'member' && thread.id) {
    const member = memberById(ws, thread.id)
    const task = member?.currentTaskId ? taskById(ws, member.currentTaskId) : undefined
    if (task) task.conversation = [...task.conversation, message]
    else ws.projectThread = [...ws.projectThread, message]
    return
  }
  if (thread.kind === 'chat') {
    return
  }
  ws.projectThread = [...ws.projectThread, message]
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'set-view': {
      const memberId =
        action.view === 'team' ? (state.memberId ?? state.currentUserId) : state.memberId
      const taskId = action.view === 'tasks' ? null : state.taskId
      let focus: Focus = { type: 'project' }
      if (action.view === 'team') focus = { type: 'member', id: memberId ?? state.currentUserId }
      if (action.view === 'project' && state.filePath) focus = { type: 'file', path: state.filePath }
      if (action.view === 'chat') focus = { type: 'chat' }
      const next = {
        ...state,
        view: action.view,
        taskId,
        memberId,
        focus,
        paletteOpen: false,
        prompt: null,
      }
      return action.view === 'chat' ? withVisibleChats(next) : next
    }
    case 'open-task':
      return {
        ...state,
        view: 'tasks',
        taskId: action.id,
        focus: { type: 'task', id: action.id },
        paletteOpen: false,
        prompt: null,
      }
    case 'close-task':
      return {
        ...state,
        view: 'tasks',
        taskId: null,
        focus: { type: 'project' },
      }
    case 'open-file':
      return {
        ...state,
        view: 'project',
        filePath: action.path,
        focus: { type: 'file', path: action.path },
        paletteOpen: false,
        prompt: null,
      }
    case 'open-member':
      return {
        ...state,
        view: 'team',
        memberId: action.id,
        focus: { type: 'member', id: action.id },
        paletteOpen: false,
        prompt: null,
      }
    case 'open-pr': {
      const pr = state.workspace.pullRequests.find((p) => p.number === action.number)
      if (pr?.taskId) {
        return {
          ...state,
          view: 'tasks',
          taskId: pr.taskId,
          focus: { type: 'pr', number: action.number },
          paletteOpen: false,
          prompt: null,
        }
      }
      return { ...state, focus: { type: 'pr', number: action.number }, paletteOpen: false }
    }
    case 'set-filter':
      return { ...state, taskFilter: action.filter, taskId: null }
    case 'set-palette':
      return { ...state, paletteOpen: action.open, prompt: action.open ? null : state.prompt }
    case 'set-prompt':
      return {
        ...state,
        prompt: action.prompt,
        paletteOpen: false,
        askDraft: action.prompt === 'ask-agent' ? state.askDraft : state.askDraft,
      }
    case 'set-ask':
      return { ...state, askDraft: action.text }
    case 'focus-composer':
      return { ...state, composerFocus: state.composerFocus + 1, prompt: null, paletteOpen: false }
    case 'toast':
      return {
        ...state,
        toasts: [...state.toasts, { id: nid(), text: action.text }].slice(-4),
        prompt: null,
        paletteOpen: false,
      }
    case 'dismiss-toast':
      return { ...state, toasts: state.toasts.filter((t) => t.id !== action.id) }
    case 'send-message': {
      const ws = structuredClone(state.workspace)
      const next = { ...state, workspace: ws }
      const sessionId = action.sessionId ?? state.activeChatId
      const session = state.chats.find((c) => c.id === sessionId)
      if ((state.view === 'chat' || state.focus.type === 'chat') && session) {
        if (!canSeeChat(session, state.currentUserId, state.workspace.license)) return state
        return {
          ...state,
          chats: pushChatMessage(state.chats, session.id, {
            id: nid(),
            authorId: action.as ?? state.currentUserId,
            body: action.body,
            at: nowIso(),
          }),
        }
      }
      appendMessage(next, {
        id: nid(),
        authorId: action.as ?? state.currentUserId,
        body: action.body,
        at: nowIso(),
      })
      return { ...next, askDraft: '' }
    }
    case 'ask-agent': {
      const ws = structuredClone(state.workspace)
      const next = { ...state, workspace: ws }
      const session = state.chats.find((c) => c.id === (action.sessionId ?? state.activeChatId))
      const preferred =
        action.agentId ??
        session?.agentId ??
        (state.focus.type === 'member' ? state.focus.id : undefined) ??
        (state.focus.type === 'task'
          ? taskById(ws, state.focus.id)?.participantIds.find((id) => memberById(ws, id)?.kind === 'agent')
          : undefined) ??
        (state.focus.type === 'file'
          ? ws.fileContents[state.focus.path]?.agentNote?.agentId
          : undefined) ??
        ws.members.find((m) => m.kind === 'agent' && m.state === 'working')?.id ??
        'payments'
      const agent = memberById(ws, preferred)
      const userMsg: Message = {
        id: nid(),
        authorId: state.currentUserId,
        body: action.body,
        at: nowIso(),
      }
      const agentMsg: Message | null = agent
        ? {
            id: nid(),
            authorId: agent.id,
            body: replyFor(state.focus, ws, agent, action.body),
            at: nowIso(),
          }
        : null
      if ((state.view === 'chat' || state.focus.type === 'chat') && session) {
        if (!canSeeChat(session, state.currentUserId, state.workspace.license)) return state
        let chats = pushChatMessage(state.chats, session.id, userMsg)
        if (agentMsg) chats = pushChatMessage(chats, session.id, agentMsg)
        chats = chats.map((c) => (c.id === session.id ? { ...c, draft: '', title: c.title === 'New Chat' ? titleFrom(action.body) : c.title } : c))
        return { ...state, workspace: ws, chats, prompt: null }
      }
      appendMessage(next, userMsg)
      if (agentMsg) appendMessage(next, agentMsg)
      if (agent) {
        pushEvent(ws, agent.id, 'replied in context', {
          taskId: state.focus.type === 'task' ? state.focus.id : agent.currentTaskId,
          file: state.focus.type === 'file' ? state.focus.path : undefined,
        })
      }
      return { ...next, askDraft: '', prompt: null }
    }
    case 'create-task': {
      const ws = structuredClone(state.workspace)
      const id = nid()
      const task: Task = {
        id,
        title: action.title,
        description: 'Created from the workspace. Fill in context as the work starts.',
        status: 'backlog',
        progress: 0,
        participantIds: action.assigneeId ? [action.assigneeId] : [state.currentUserId],
        files: [],
        remaining: ['Write the first step'],
        conversation: [],
        activity: [
          {
            id: nid(),
            at: nowIso(),
            actorId: state.currentUserId,
            text: 'created this task',
          },
        ],
        changes: [],
        tests: [],
      }
      ws.tasks = [task, ...ws.tasks]
      pushEvent(ws, state.currentUserId, `created “${action.title}”`, { taskId: id })
      return {
        ...state,
        workspace: ws,
        view: 'tasks',
        taskId: id,
        focus: { type: 'task', id },
        prompt: null,
        paletteOpen: false,
      }
    }
    case 'assign': {
      const ws = structuredClone(state.workspace)
      const task = taskById(ws, action.taskId)
      const member = memberById(ws, action.memberId)
      if (task && member && !task.participantIds.includes(member.id)) {
        task.participantIds = [...task.participantIds, member.id]
        if (member.kind === 'agent') {
          member.currentTaskId = task.id
          if (member.state === 'idle' || member.state === 'away') {
            member.state = 'working'
            member.activity = `Assigned to ${task.title}`
          }
        }
        pushEvent(ws, state.currentUserId, `assigned ${member.name} to “${task.title}”`, {
          taskId: task.id,
        })
      }
      return { ...state, workspace: ws, prompt: null, focus: { type: 'task', id: action.taskId }, view: 'tasks', taskId: action.taskId }
    }
    case 'set-status': {
      const ws = structuredClone(state.workspace)
      const task = taskById(ws, action.taskId)
      if (task) {
        task.status = action.status
        if (action.status === 'completed') task.progress = 100
        pushEvent(ws, state.currentUserId, `moved “${task.title}” to ${action.status.replace('_', ' ')}`, {
          taskId: task.id,
        })
      }
      return { ...state, workspace: ws }
    }
    case 'start-agent': {
      const ws = structuredClone(state.workspace)
      const agent = memberById(ws, action.agentId)
      const task =
        (action.taskId ? taskById(ws, action.taskId) : undefined) ??
        (state.taskId ? taskById(ws, state.taskId) : undefined) ??
        ws.tasks.find((t) => t.status === 'in_progress')
      if (agent && task) {
        agent.state = 'working'
        agent.currentTaskId = task.id
        agent.activity = `Working on ${task.title}`
        if (!task.participantIds.includes(agent.id)) {
          task.participantIds = [...task.participantIds, agent.id]
        }
        pushEvent(ws, agent.id, `started on “${task.title}”`, { taskId: task.id })
      }
      return {
        ...state,
        workspace: ws,
        prompt: null,
        view: 'team',
        memberId: action.agentId,
        focus: { type: 'member', id: action.agentId },
      }
    }
    case 'agent-state': {
      const ws = structuredClone(state.workspace)
      const agent = memberById(ws, action.agentId)
      if (agent) {
        agent.state = action.state
        agent.activity = action.activity
        pushEvent(ws, agent.id, action.activity.toLowerCase(), { taskId: agent.currentTaskId })
      }
      return { ...state, workspace: ws }
    }
    case 'review-file':
      return {
        ...state,
        view: 'project',
        filePath: action.path,
        focus: { type: 'file', path: action.path },
      }
    case 'accept-file': {
      const ws = structuredClone(state.workspace)
      const file = ws.fileContents[action.path]
      if (file) {
        file.diff = undefined
        file.activity = [...file.activity, `${actorName(state)} accepted the current change`]
      }
      pushEvent(ws, state.currentUserId, `accepted changes in ${action.path.split('/').pop() ?? action.path}`, {
        file: action.path,
      })
      return { ...state, workspace: ws }
    }
    case 'reject-file': {
      const ws = structuredClone(state.workspace)
      const file = ws.fileContents[action.path]
      if (file) {
        file.activity = [...file.activity, `${actorName(state)} rejected the current change`]
      }
      pushEvent(ws, state.currentUserId, `rejected changes in ${action.path.split('/').pop() ?? action.path}`, {
        file: action.path,
      })
      return { ...state, workspace: ws }
    }
    case 'set-chat-draft':
    case 'set-chat-model':
    case 'set-chat-branch':
    case 'set-chat-agent': {
      const session = state.chats.find((c) => c.id === action.sessionId)
      if (!session || !canSeeChat(session, state.currentUserId, state.workspace.license)) return state
      return {
        ...state,
        chats: state.chats.map((c) => {
          if (c.id !== action.sessionId) return c
          if (action.type === 'set-chat-draft') return { ...c, draft: action.text }
          if (action.type === 'set-chat-model') return { ...c, model: action.model }
          if (action.type === 'set-chat-branch') return { ...c, branch: action.branch }
          return { ...c, agentId: action.agentId }
        }),
      }
    }
    case 'attach-chat':
    case 'detach-chat': {
      const session = state.chats.find((c) => c.id === action.sessionId)
      if (!session || !canSeeChat(session, state.currentUserId, state.workspace.license)) return state
      return {
        ...state,
        chats: state.chats.map((c) => {
          if (c.id !== action.sessionId) return c
          if (action.type === 'attach-chat') {
            if (action.kind === 'file' && !c.files.includes(action.value)) {
              return { ...c, files: [...c.files, action.value] }
            }
            if (action.kind === 'mcp' && !c.mcps.includes(action.value)) {
              return { ...c, mcps: [...c.mcps, action.value] }
            }
            return c
          }
          if (action.kind === 'file') return { ...c, files: c.files.filter((f) => f !== action.value) }
          return { ...c, mcps: c.mcps.filter((m) => m !== action.value) }
        }),
      }
    }
    case 'new-chat-tab': {
      const chat = freshChat(state.currentUserId, action.agentId)
      return {
        ...state,
        view: 'chat',
        focus: { type: 'chat' },
        chats: [...state.chats, chat],
        activeChatId: chat.id,
        splitChatIds: state.splitChatIds.length > 1 ? state.splitChatIds : [chat.id],
      }
    }
    case 'select-chat-tab': {
      const session = state.chats.find((c) => c.id === action.id)
      if (!session || !canSeeChat(session, state.currentUserId, state.workspace.license)) return state
      const inSplit = state.splitChatIds.includes(action.id)
      const splitChatIds =
        state.splitChatIds.length <= 1
          ? [action.id]
          : inSplit
            ? state.splitChatIds
            : state.splitChatIds.map((id, i) => (id === state.activeChatId || i === 0 ? action.id : id))
      return { ...state, activeChatId: action.id, splitChatIds: unique(splitChatIds) }
    }
    case 'close-chat-tab': {
      const session = state.chats.find((c) => c.id === action.id)
      if (!session || session.ownerId !== state.currentUserId) return state
      const chats = state.chats.filter((c) => c.id !== action.id)
      return withVisibleChats({ ...state, chats })
    }
    case 'clear-chat': {
      const session = state.chats.find((c) => c.id === action.sessionId)
      if (!session || !canSeeChat(session, state.currentUserId, state.workspace.license)) return state
      return {
        ...state,
        chats: state.chats.map((c) =>
          c.id === action.sessionId ? { ...c, messages: [], draft: '', title: 'New Chat' } : c,
        ),
      }
    }
    case 'split-right': {
      if (state.splitChatIds.length >= MAX_SPLITS) {
        return {
          ...state,
          toasts: [...state.toasts, { id: nid(), text: 'Split is limited to 5 agents' }].slice(-4),
        }
      }
      const unused = visibleChats(state.chats, state.currentUserId, state.workspace.license).find(
        (c) => !state.splitChatIds.includes(c.id),
      )
      const next = unused ?? freshChat(state.currentUserId)
      const chats = unused ? state.chats : [...state.chats, next]
      return {
        ...state,
        chats,
        activeChatId: next.id,
        splitChatIds: [...state.splitChatIds, next.id],
        view: 'chat',
        focus: { type: 'chat' },
      }
    }
    case 'unsplit-pane': {
      const splitChatIds = state.splitChatIds.filter((id) => id !== action.id)
      const next = splitChatIds.length > 0 ? splitChatIds : [state.activeChatId]
      return {
        ...state,
        splitChatIds: next,
        activeChatId: next.includes(state.activeChatId) ? state.activeChatId : next[0],
      }
    }
    case 'switch-user': {
      if (!state.workspace.members.some((m) => m.id === action.id && m.kind === 'human')) return state
      const person = memberById(state.workspace, action.id)
      return withVisibleChats({
        ...state,
        currentUserId: action.id,
        prompt: null,
        paletteOpen: false,
        toasts: [
          ...state.toasts,
          { id: nid(), text: `Viewing as ${person?.name ?? action.id}` },
        ].slice(-4),
      })
    }
    case 'toggle-license': {
      const ws = structuredClone(state.workspace)
      const nextKind = ws.license.kind === 'codex' ? 'standard' : 'codex'
      ws.license = { kind: nextKind }
      const codex = ws.integrations.find((item) => item.id === 'codex')
      if (codex) {
        codex.detail = nextKind === 'codex' ? 'team can see all chats' : 'chats stay private'
      }
      return withVisibleChats({
        ...state,
        workspace: ws,
        toasts: [
          ...state.toasts,
          {
            id: nid(),
            text:
              nextKind === 'codex'
                ? 'Codex license on — team can see everyone’s chats'
                : 'Chats are private again',
          },
        ].slice(-4),
      })
    }
    case 'live-tick': {
      const ws = structuredClone(state.workspace)
      const tick = liveTicks[state.tick % liveTicks.length]
      const actor = memberById(ws, tick.actorId)
      if (actor) {
        actor.activity = tick.text.replace(/^is /, '').replace(/^completed /, 'Completed ')
        if (tick.text.includes('Away') || tick.actorId === 'martin' && tick.text.startsWith('completed')) {
          actor.state = tick.actorId === 'martin' ? 'away' : actor.state
        } else if (actor.kind === 'agent') {
          actor.state = 'working'
        } else if (actor.id !== 'martin') {
          actor.state = 'active'
        }
      }
      ws.events = [
        { ...tick, id: nid(), at: nowIso() },
        ...ws.events.filter((e) => !(e.actorId === tick.actorId && e.text === tick.text)),
      ].slice(0, 40)
      return { ...state, workspace: ws, tick: state.tick + 1 }
    }
    default:
      return state
  }
}

type Store = State & {
  currentUser: Member
  canViewAllChats: boolean
  dispatch: Dispatch<Action>
  openView: (view: View) => void
  openTask: (id: string) => void
  openFile: (path: string) => void
  openMember: (id: string) => void
  openPr: (n: number) => void
  toast: (text: string) => void
  send: (body: string) => void
  ask: (body: string, agentId?: string) => void
}

const Ctx = createContext<Store | null>(null)

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initial)

  useEffect(() => {
    const id = window.setInterval(() => dispatch({ type: 'live-tick' }), 3800)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        dispatch({ type: 'set-palette', open: !state.paletteOpen })
      }
      if (e.key === 'Escape') {
        dispatch({ type: 'set-palette', open: false })
        dispatch({ type: 'set-prompt', prompt: null })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state.paletteOpen])

  useEffect(() => {
    if (state.toasts.length === 0) return
    const last = state.toasts[state.toasts.length - 1]
    const id = window.setTimeout(() => dispatch({ type: 'dismiss-toast', id: last.id }), 2400)
    return () => window.clearTimeout(id)
  }, [state.toasts])

  const currentUser = useMemo(
    () =>
      state.workspace.members.find((m) => m.id === state.currentUserId) ??
      state.workspace.members[0],
    [state.workspace.members, state.currentUserId],
  )
  const visible = useMemo(
    () => visibleChats(state.chats, state.currentUserId, state.workspace.license),
    [state.chats, state.currentUserId, state.workspace.license],
  )
  const teamVisibility = canViewAllChats(state.workspace.license)

  const openView = useCallback((view: View) => dispatch({ type: 'set-view', view }), [])
  const openTask = useCallback((id: string) => dispatch({ type: 'open-task', id }), [])
  const openFile = useCallback((path: string) => dispatch({ type: 'open-file', path }), [])
  const openMember = useCallback((id: string) => dispatch({ type: 'open-member', id }), [])
  const openPr = useCallback((n: number) => dispatch({ type: 'open-pr', number: n }), [])
  const toast = useCallback((text: string) => dispatch({ type: 'toast', text }), [])
  const send = useCallback((body: string) => dispatch({ type: 'send-message', body }), [])
  const ask = useCallback(
    (body: string, agentId?: string) => dispatch({ type: 'ask-agent', body, agentId }),
    [],
  )

  const value = useMemo(
    () => ({
      ...state,
      chats: visible,
      currentUser,
      canViewAllChats: teamVisibility,
      dispatch,
      openView,
      openTask,
      openFile,
      openMember,
      openPr,
      toast,
      send,
      ask,
    }),
    [
      state,
      visible,
      currentUser,
      teamVisibility,
      openView,
      openTask,
      openFile,
      openMember,
      openPr,
      toast,
      send,
      ask,
    ],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useWorkspace() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useWorkspace outside provider')
  return ctx
}

export function messagesFor(state: State): Message[] {
  const { focus, workspace, view, chats, activeChatId } = state
  if (focus.type === 'chat' || view === 'chat') {
    const session = chats.find((c) => c.id === activeChatId)
    if (!session) return []
    if (!canSeeChat(session, state.currentUserId, workspace.license)) return []
    return session.messages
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

export function focusTitle(state: Pick<State, 'focus' | 'workspace'>): string {
  const { focus, workspace } = state
  if (focus.type === 'task') return taskById(workspace, focus.id)?.title ?? 'Task'
  if (focus.type === 'file') return focus.path.split('/').pop() ?? focus.path
  if (focus.type === 'member') {
    const member = memberById(workspace, focus.id)
    return member ? displayName(member) : 'Teammate'
  }
  if (focus.type === 'pr') return `PR #${focus.number}`
  if (focus.type === 'chat') return 'New Chat'
  return workspace.name
}

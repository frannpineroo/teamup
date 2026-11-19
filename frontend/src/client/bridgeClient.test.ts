import { describe, expect, it, vi } from 'vitest'
import { BridgeClient, bridgeError } from './bridgeClient'
import { ApiError } from './types'

describe('bridgeError', () => {
  it('turns a Wails rejection with a {code, message} cause into an ApiError', () => {
    const err = bridgeError(Object.assign(new Error('x'), { cause: { code: 'not_a_repo', message: 'nope' } }))
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ code: 'not_a_repo', message: 'nope' })
  })

  it('accepts the cause as a JSON string', () => {
    const err = bridgeError(Object.assign(new Error('x'), { cause: '{"code":"clone_failed","message":"Repository not found."}' }))
    expect(err).toMatchObject({ code: 'clone_failed', message: 'Repository not found.' })
  })

  it('leaves anything else alone', () => {
    const original = new Error('plain')
    expect(bridgeError(original)).toBe(original)
  })
})

describe('BridgeClient.notifications', () => {
  it('sends the target as JSON and delivers notification:open to every listener', async () => {
    const listeners: Record<string, (e: { data: unknown }) => void> = {}
    const api = { Notify: vi.fn(async () => {}) }
    Object.assign(window, {
      teamup: api,
      wails: { Events: { On: (name: string, cb: (e: { data: unknown }) => void) => ((listeners[name] = cb), () => {}) } },
    })
    const client = new BridgeClient()
    await client.notifications.notify('t', 'b', { kind: 'terminal', terminalId: 'term-1' })
    expect(api.Notify).toHaveBeenCalledWith('t', 'b', '{"kind":"terminal","terminalId":"term-1"}')

    const first = vi.fn()
    const second = vi.fn()
    const off = client.notifications.onOpen(first)
    client.notifications.onOpen(second)
    listeners['notification:open']({ data: { kind: 'task', workspaceId: 'w', taskId: 'x' } })
    expect(first).toHaveBeenCalledWith({ kind: 'task', workspaceId: 'w', taskId: 'x' })
    expect(second).toHaveBeenCalledTimes(1)

    off()
    listeners['notification:open']({ data: { kind: 'terminal', terminalId: 'term-2' } })
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(2)
  })
})

describe('BridgeClient.assignments', () => {
  it('maps the port to the bridge and delivers assignment:new', async () => {
    const listeners: Record<string, (e: { data: unknown }) => void> = {}
    const api = {
      UnseenAssignments: vi.fn(async () => []),
      SeeAssignment: vi.fn(async () => {}),
      CheckAssignments: vi.fn(async () => {}),
    }
    Object.assign(window, {
      teamup: api,
      wails: { Events: { On: (name: string, cb: (e: { data: unknown }) => void) => ((listeners[name] = cb), () => {}) } },
    })
    const client = new BridgeClient()
    expect(await client.assignments.unseen()).toEqual([])
    await client.assignments.see('w', 't')
    expect(api.SeeAssignment).toHaveBeenCalledWith('w', 't')
    client.assignments.check()
    expect(api.CheckAssignments).toHaveBeenCalledTimes(1)
    const seen = vi.fn()
    client.assignments.onNew(seen)
    listeners['assignment:new']({ data: { taskId: 't' } })
    expect(seen).toHaveBeenCalledWith({ taskId: 't' })
  })

  it('reports terminal:waiting to its listeners', () => {
    const listeners: Record<string, (e: { data: unknown }) => void> = {}
    Object.assign(window, {
      teamup: {},
      wails: { Events: { On: (name: string, cb: (e: { data: unknown }) => void) => ((listeners[name] = cb), () => {}) } },
    })
    const client = new BridgeClient()
    const seen = vi.fn()
    client.terminal.onWaiting(seen)
    listeners['terminal:waiting']({ data: { id: 't1', cli: 'Codex' } })
    expect(seen).toHaveBeenCalledWith({ id: 't1', cli: 'Codex' })
  })
})

describe('BridgeClient.worktrees', () => {
  it('maps the port to the bridge', async () => {
    const api = {
      WorktreeList: vi.fn(async () => []),
      WorktreeCreate: vi.fn(async () => ({ path: '/w' })),
      WorktreeRename: vi.fn(async () => {}),
      WorktreeLink: vi.fn(async () => {}),
      WorktreeChanges: vi.fn(async () => ({ uncommitted: 1, unpushed: 2 })),
      WorktreeRemove: vi.fn(async () => {}),
      WorktreeSelect: vi.fn(async () => {}),
      TerminalOpen: vi.fn(async () => ({ id: 't', cli: '', title: 'Shell', active: false, worktree: '/w' })),
    }
    Object.assign(window, { teamup: api, wails: { Events: { On: () => () => {} } } })
    const client = new BridgeClient()
    expect(await client.worktrees.list()).toEqual([])
    await client.worktrees.create({ name: 'n', branch: 'b', taskId: 't' })
    expect(api.WorktreeCreate).toHaveBeenCalledWith('{"name":"n","branch":"b","taskId":"t"}')
    await client.worktrees.rename('/w', 'x')
    expect(api.WorktreeRename).toHaveBeenCalledWith('/w', 'x')
    await client.worktrees.link('/w', 't')
    expect(api.WorktreeLink).toHaveBeenCalledWith('/w', 't')
    expect(await client.worktrees.changes('/w')).toEqual({ uncommitted: 1, unpushed: 2 })
    await client.worktrees.remove('/w', true, 3)
    expect(api.WorktreeRemove).toHaveBeenCalledWith('/w', true, 3)
    await client.worktrees.select('ws', '/w')
    expect(api.WorktreeSelect).toHaveBeenCalledWith('ws', '/w')
    await client.terminal.open('', '', 80, 24, undefined, '/w')
    expect(api.TerminalOpen).toHaveBeenCalledWith('', '', '', 0, '', 80, 24, '/w')
  })
})

describe('BridgeClient.terminal', () => {
  it('decodes terminal:data by id and passes open through', async () => {
    const listeners: Record<string, (e: { data: unknown }) => void> = {}
    const api = {
      TerminalOpen: vi.fn(async () => ({ id: 't1', cli: 'claude', title: 'Claude Code', active: false })),
      TerminalWrite: vi.fn(async () => {}),
    }
    Object.assign(window, {
      teamup: api,
      wails: { Events: { On: (name: string, cb: (e: { data: unknown }) => void) => ((listeners[name] = cb), () => {}) } },
    })
    const client = new BridgeClient()
    // Output before open resolves is held for the view.
    listeners['terminal:data']({ data: { id: 't1', data: btoa('prompt$ ') } })
    const info = await client.terminal.open('', 'claude', 80, 24)
    expect(api.TerminalOpen).toHaveBeenCalledWith('', 'claude', '', 0, '', 80, 24, '')
    await client.terminal.open('', 'claude', 80, 24, { id: 'task-12', seq: 12 })
    expect(api.TerminalOpen).toHaveBeenLastCalledWith('', 'claude', 'task-12', 12, '', 80, 24, '')
    await client.terminal.open('', 'claude', 80, 24, { id: 'task-12', seq: 12, prompt: 'P' })
    expect(api.TerminalOpen).toHaveBeenLastCalledWith('', 'claude', 'task-12', 12, 'P', 80, 24, '')
    const got: string[] = []
    client.terminal.onData(info.id, (b) => got.push(new TextDecoder().decode(b)))
    listeners['terminal:data']({ data: { id: 't2', data: btoa('other') } })
    expect(got).toEqual(['prompt$ '])
    const exit = vi.fn()
    client.terminal.onExit('t1', exit)
    listeners['terminal:exit']({ data: { id: 't1', code: 0 } })
    expect(exit).toHaveBeenCalledWith(0)
    client.terminal.write('t1', 'ls\r')
    expect(api.TerminalWrite).toHaveBeenCalledWith('t1', 'ls\r')
    delete (window as { teamup?: unknown }).teamup
    delete (window as { wails?: unknown }).wails
  })
})

/** window.teamup with these methods; any other one is a no-op mock. */
function installBridge<T extends Record<string, ReturnType<typeof vi.fn>>>(methods: T): T {
  const api = new Proxy(methods, {
    get: (target, name: string) => (target as Record<string, unknown>)[name] ?? vi.fn(async () => undefined),
  })
  Object.assign(window, { teamup: api })
  return methods
}

describe('BridgeClient projects', () => {
  it('maps the project calls to the bridge', async () => {
    const api = installBridge({
      CreateWorkspace: vi.fn(async () => ({ id: 'ws-2', orgId: 'o', name: 'Shop', repoUrl: null, defaultBranch: 'main', role: 'owner' })),
      UpdateWorkspace: vi.fn(async () => ({ id: 'ws-2', orgId: 'o', name: 'New', repoUrl: null, defaultBranch: 'main', role: 'owner' })),
      ListWorkspaceMembers: vi.fn(async () => ({ members: [] })),
      CreateInvitation: vi.fn(async () => ({ invitation: {}, token: 't' })),
      ListInvitations: vi.fn(async () => ({ invitations: [{ id: 'i' }] })),
      RevokeInvitation: vi.fn(async () => undefined),
      AcceptInvitation: vi.fn(async () => ({ workspace: { id: 'ws-2' } })),
      RecentWorkspaces: vi.fn(async () => null),
      InspectFolder: vi.fn(async () => ({ root: '/r', remoteUrl: '', matches: [] })),
      CloneTo: vi.fn(async () => ({ root: '/p/app', remoteUrl: 'u', matches: [] })),
      LinkWorkspace: vi.fn(async () => ({ path: '/r', state: 'linked', branch: 'main' })),
      CloseWorkspace: vi.fn(async () => undefined),
    })
    const c = new BridgeClient()
    expect((await c.createWorkspace({ name: 'Shop' })).id).toBe('ws-2')
    expect(api.CreateWorkspace).toHaveBeenCalledWith('{"name":"Shop"}')
    await c.updateWorkspace('ws-2', { name: 'New' })
    expect(api.UpdateWorkspace).toHaveBeenCalledWith('ws-2', '{"name":"New"}')
    expect(await c.listWorkspaceMembers('ws-2')).toEqual([])
    await c.createInvitation('ws-2', 'a@b.c', 'member')
    expect(api.CreateInvitation).toHaveBeenCalledWith('ws-2', 'a@b.c', 'member')
    expect(await c.listInvitations('ws-2')).toEqual([{ id: 'i' }])
    await c.revokeInvitation('ws-2', 'i')
    expect(api.RevokeInvitation).toHaveBeenCalledWith('ws-2', 'i')
    expect((await c.acceptInvitation('tok')).workspace.id).toBe('ws-2')
    // Go returns null for an empty slice.
    expect(await c.projects.recent()).toEqual([])
    await c.projects.inspectFolder('/r')
    expect(api.InspectFolder).toHaveBeenCalledWith('/r')
    await c.projects.cloneTo('u', '/p')
    expect(api.CloneTo).toHaveBeenCalledWith('u', '/p')
    await c.projects.link('ws-2', '/r')
    expect(api.LinkWorkspace).toHaveBeenCalledWith('ws-2', '/r')
    await c.projects.close('ws')
    expect(api.CloseWorkspace).toHaveBeenCalled()
  })

  it('turns a project bridge failure into an ApiError', async () => {
    installBridge({
      InspectFolder: vi.fn(async () => {
        throw { cause: JSON.stringify({ code: 'not_a_repo', message: 'no' }) }
      }),
    })
    await expect(new BridgeClient().projects.inspectFolder('/x')).rejects.toMatchObject({ code: 'not_a_repo' })
  })
})

describe('BridgeClient members and access', () => {
  it('maps the member and delete calls', async () => {
    const api = installBridge({
      UpdateMember: vi.fn(async () => ({ user: { id: 'u2' }, role: 'admin' })),
      RemoveMember: vi.fn(async () => undefined),
      DeleteWorkspace: vi.fn(async () => undefined),
    })
    const c = new BridgeClient()
    expect((await c.updateMember('ws', 'u2', 'admin')).role).toBe('admin')
    expect(api.UpdateMember).toHaveBeenCalledWith('ws', 'u2', 'admin')
    await c.removeMember('ws', 'u2')
    expect(api.RemoveMember).toHaveBeenCalledWith('ws', 'u2')
    await c.deleteWorkspace('ws')
    expect(api.DeleteWorkspace).toHaveBeenCalledWith('ws')
  })

  it('a revoked status reaches onRevoked', async () => {
    const listeners: Record<string, (e: { data: unknown }) => void> = {}
    installBridge({ Resume: vi.fn(async () => undefined) })
    Object.assign(window, {
      wails: { Events: { On: (name: string, cb: (e: { data: unknown }) => void) => ((listeners[name] = cb), () => {}) } },
    })
    const onRevoked = vi.fn()
    const onStatus = vi.fn()
    new BridgeClient().subscribe('ws', {
      lastSeq: () => 0,
      onOps: () => {},
      onPresence: () => {},
      onTyping: () => {},
      onStatus,
      onResync: () => {},
      onRevoked,
    })
    listeners['teamup:status']({ data: { status: 'error', detail: 'access revoked', revoked: true } })
    expect(onRevoked).toHaveBeenCalledTimes(1)
  })
})

describe('BridgeClient sign-in and invitations', () => {
  it('maps the sign-in and invitation calls to the bridge', async () => {
    const api = installBridge({
      AuthMethods: vi.fn(async () => ({ methods: ['email', 'github'] })),
      EmailSend: vi.fn(async () => undefined),
      EmailVerify: vi.fn(async () => ({ user: { id: 'u1' }, orgs: [], workspaces: [] })),
      CancelSignIn: vi.fn(async () => undefined),
      SignedOutReason: vi.fn(async () => ({ reason: 'expired', email: 'user@example.com' })),
      ListMyInvitations: vi.fn(async () => ({ invitations: [{ id: 'inv-1' }] })),
      AcceptInvitationByID: vi.fn(async () => ({ workspace: { id: 'ws-2' } })),
      DeclineInvitation: vi.fn(async () => undefined),
    })
    const c = new BridgeClient()
    expect(await c.authMethods()).toEqual(['email', 'github'])
    await c.emailSend('user@example.com')
    expect(api.EmailSend).toHaveBeenCalledWith('user@example.com')
    await c.emailVerify('user@example.com', 'ABCD-EFGH')
    expect(api.EmailVerify).toHaveBeenCalledWith('user@example.com', 'ABCD-EFGH', '')
    await c.cancelSignIn()
    expect(api.CancelSignIn).toHaveBeenCalled()
    expect(await c.signedOutReason()).toEqual({ reason: 'expired', email: 'user@example.com' })
    expect(await c.listMyInvitations()).toEqual([{ id: 'inv-1' }])
    expect((await c.acceptInvitationById('inv-1')).workspace.id).toBe('ws-2')
    expect(api.AcceptInvitationByID).toHaveBeenCalledWith('inv-1')
    await c.declineInvitation('inv-1')
    expect(api.DeclineInvitation).toHaveBeenCalledWith('inv-1')

    installBridge({
      EmailVerify: vi.fn(async () => {
        throw { cause: JSON.stringify({ code: 'invalid_code', message: 'invalid or expired code' }) }
      }),
    })
    const err = await new BridgeClient().emailVerify('user@example.com', 'ABCD-EFGH').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ code: 'invalid_code' })
  })

  it('onAuthExpired listens to auth:expired', () => {
    const listeners: Record<string, (e: { data: unknown }) => void> = {}
    const off = vi.fn()
    installBridge({})
    Object.assign(window, {
      wails: { Events: { On: (name: string, cb: (e: { data: unknown }) => void) => ((listeners[name] = cb), off) } },
    })
    const cb = vi.fn()
    const unsubscribe = new BridgeClient().onAuthExpired(cb)
    listeners['auth:expired']({ data: null })
    expect(cb).toHaveBeenCalledTimes(1)
    expect(unsubscribe).toBe(off)
    delete (window as { wails?: unknown }).wails
  })
})

describe('BridgeClient files and editors', () => {
  it('lists files from the selected worktree through GitListFiles', async () => {
    const api = { GitListFiles: vi.fn(async () => ({ files: ['file with spaces.txt'], truncated: true })) }
    Object.assign(window, { teamup: api, wails: { Events: { On: () => () => {} } } })
    const client = new BridgeClient()
    expect(await client.git.listFiles()).toEqual({ files: ['file with spaces.txt'], truncated: true })
    expect(api.GitListFiles).toHaveBeenCalledWith()
  })

  it('lists editors and opens a path without changing its arguments', async () => {
    const editors = [{ id: 'vscode', name: 'Visual Studio Code', installed: true }, { id: 'cursor', name: 'Cursor', installed: false }]
    const api = { EditorList: vi.fn(async () => editors), EditorOpen: vi.fn(async () => {}) }
    Object.assign(window, { teamup: api, wails: { Events: { On: () => () => {} } } })
    const client = new BridgeClient()
    expect(await client.editors.list()).toEqual(editors)
    expect(api.EditorList).toHaveBeenCalledWith()
    await client.editors.open('vscode', 'file with spaces.txt')
    expect(api.EditorOpen).toHaveBeenCalledWith('vscode', 'file with spaces.txt')
    api.EditorOpen.mockRejectedValueOnce(Object.assign(new Error('missing'), { cause: { code: 'editor_missing', message: 'editor is not installed' } }))
    await expect(client.editors.open('cursor', 'file.txt')).rejects.toMatchObject({ code: 'editor_missing' })
  })
})

describe('BridgeClient summaries', () => {
  it('reads the summaries through Summaries', async () => {
    const body = { enabled: true, team: null, attention: [], branches: [], agents: [] }
    const api = { Summaries: vi.fn(async () => body) }
    Object.assign(window, { teamup: api, wails: { Events: { On: () => () => {} } } })
    expect(await new BridgeClient().summaries('ws-1')).toEqual(body)
    expect(api.Summaries).toHaveBeenCalledWith('ws-1')
  })

  it('onSummary listens to teamup:summary and unsubscribes', () => {
    const listeners: Record<string, (e: { data: unknown }) => void> = {}
    const off = vi.fn()
    installBridge({})
    Object.assign(window, {
      wails: { Events: { On: (name: string, cb: (e: { data: unknown }) => void) => ((listeners[name] = cb), off) } },
    })
    const cb = vi.fn()
    const unsubscribe = new BridgeClient().onSummary(cb)
    const payload = { workspaceId: 'ws-1', scope: 'branch', subjectId: 'feat/x', status: 'ready', generatedAt: null }
    listeners['teamup:summary']({ data: payload })
    expect(cb).toHaveBeenCalledWith(payload)
    expect(unsubscribe).toBe(off)
    delete (window as { wails?: unknown }).wails
  })

  it('looks up the local terminal, task and current run status by agent-run ID', async () => {
    const target = { terminalId: 'terminal-1', taskId: 'task-42', status: 'paused' }
    const api = { AgentRunTarget: vi.fn(async (_runId: string) => target) }
    Object.assign(window, { teamup: api, wails: { Events: { On: () => () => {} } } })
    expect(await new BridgeClient().agentRunTarget('run-1')).toEqual(target)
    expect(api.AgentRunTarget).toHaveBeenCalledWith('run-1')
  })
})

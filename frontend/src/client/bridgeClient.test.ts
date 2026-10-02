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
    const info = await client.terminal.open('claude', 80, 24)
    expect(api.TerminalOpen).toHaveBeenCalledWith('claude', '', 0, '', 80, 24)
    await client.terminal.open('claude', 80, 24, { id: 'task-12', seq: 12 })
    expect(api.TerminalOpen).toHaveBeenLastCalledWith('claude', 'task-12', 12, '', 80, 24)
    await client.terminal.open('claude', 80, 24, { id: 'task-12', seq: 12, prompt: 'P' })
    expect(api.TerminalOpen).toHaveBeenLastCalledWith('claude', 'task-12', 12, 'P', 80, 24)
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
    await c.projects.close()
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

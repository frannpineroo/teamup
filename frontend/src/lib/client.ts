export interface User {
  id: string
  email: string
  name: string
  avatarUrl?: string
}

export interface OpResult {
  clientId: string
  seq: number
  recordId?: string
  error?: string
}

export interface Operation {
  type: string
  data: Record<string, any>
  clientId: string
}

export interface WorkspaceClient {
  login(provider: 'github' | 'google'): Promise<void>
  logout(): Promise<void>
  getCurrentUser(): Promise<User | null>
  
  listWorkspaces(): Promise<any[]>
  getWorkspace(id: string): Promise<{workspace: any, seq: number}>
  
  applyOps(workspaceId: string, ops: Operation[]): Promise<{results: OpResult[]}>
}

export class MockClient implements WorkspaceClient {
  async login(_provider: 'github' | 'google'): Promise<void> {
    return Promise.resolve()
  }
  
  async logout(): Promise<void> {
    return Promise.resolve()
  }
  
  async getCurrentUser(): Promise<User | null> {
    return {
      id: 'francisco',
      email: 'francisco@example.com',
      name: 'Francisco',
      avatarUrl: undefined,
    }
  }
  
  async listWorkspaces(): Promise<any[]> {
    const { workspaceSeed } = await import('../data/workspace')
    return [workspaceSeed]
  }
  
  async getWorkspace(id: string): Promise<{workspace: any, seq: number}> {
    const { workspaceSeed } = await import('../data/workspace')
    if (id !== workspaceSeed.id) {
      throw new Error('Workspace not found')
    }
    return {
      workspace: JSON.parse(JSON.stringify(workspaceSeed)),
      seq: 0,
    }
  }
  
  async applyOps(
    _workspaceId: string,
    ops: Operation[]
  ): Promise<{results: OpResult[]}> {
    return {
      results: ops.map((op) => ({
        clientId: op.clientId,
        seq: Math.floor(Math.random() * 10000),
        recordId: op.data.id || `mock_${Date.now()}`,
      })),
    }
  }
}

export const client: WorkspaceClient = new MockClient()

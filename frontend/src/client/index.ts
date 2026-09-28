/**
 * The `WorkspaceClient` for this runtime. teamup is a desktop product: the frontend only
 * runs inside the Wails app, through `BridgeClient`. Without the bridge, startup fails
 * loudly instead of showing made-up data.
 */

import { BridgeClient, hasBridge } from './bridgeClient'
import type { WorkspaceClient } from './types'

function createClient(): WorkspaceClient {
  if (hasBridge()) return new BridgeClient()
  throw new Error('No backend: teamup runs inside the desktop app')
}

export const client: WorkspaceClient = createClient()

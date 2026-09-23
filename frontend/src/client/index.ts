/**
 * Picks the `WorkspaceClient` implementation for this runtime.
 *
 * The Wails bridge is only present inside the desktop app, so it wins when available.
 * Otherwise the browser build needs `VITE_API_URL` pointing at a real server. There is no
 * in-memory fallback: without either, startup fails loudly instead of showing made-up data.
 */

import { BridgeClient, hasBridge } from './bridgeClient'
import { HttpClient } from './httpClient'
import type { WorkspaceClient } from './types'

function createClient(): WorkspaceClient {
  if (hasBridge()) return new BridgeClient()
  const apiUrl = (import.meta.env?.VITE_API_URL as string | undefined)?.trim()
  if (apiUrl) return new HttpClient(apiUrl)
  throw new Error('No backend: run inside the desktop app or set VITE_API_URL to the server URL')
}

export const client: WorkspaceClient = createClient()

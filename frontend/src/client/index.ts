/**
 * Picks the `WorkspaceClient` implementation for this runtime.
 *
 * Order matters: the Wails bridge is only present inside the desktop app, so it wins when
 * available. Otherwise a `VITE_API_URL` means the browser build is pointed at a real server.
 * With neither, `npm run dev` and tests fall back to the in-memory mock — the only mode that
 * needs no infrastructure.
 */

import { BridgeClient, hasBridge } from './bridgeClient'
import { HttpClient } from './httpClient'
import { MockClient } from './mock/mockClient'
import type { WorkspaceClient } from './types'

function createClient(): WorkspaceClient {
  if (hasBridge()) return new BridgeClient()
  const apiUrl = (import.meta.env?.VITE_API_URL as string | undefined)?.trim()
  if (apiUrl) return new HttpClient(apiUrl)
  return new MockClient()
}

export const client: WorkspaceClient = createClient()

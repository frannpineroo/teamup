/**
 * Routes terminal output by session id. The desktop may emit a session's first bytes (its
 * prompt) before `open()` resolves and the view subscribes, so anything for an id without
 * a subscriber is held until the first one arrives.
 */

export type TerminalRouter = {
  data(id: string, bytes: Uint8Array): void
  exit(id: string, code: number): void
  onData(id: string, cb: (bytes: Uint8Array) => void): () => void
  onExit(id: string, cb: (code: number) => void): () => void
  forget(id: string): void
}

export function createTerminalRouter(): TerminalRouter {
  const dataSubs = new Map<string, Set<(b: Uint8Array) => void>>()
  const exitSubs = new Map<string, Set<(code: number) => void>>()
  const heldData = new Map<string, Uint8Array[]>()
  const heldExit = new Map<string, number>()

  const subscribe = <T>(subs: Map<string, Set<T>>, id: string, cb: T) => {
    let set = subs.get(id)
    if (!set) subs.set(id, (set = new Set()))
    set.add(cb)
    return () => {
      set.delete(cb)
      if (set.size === 0) subs.delete(id)
    }
  }

  return {
    data(id, bytes) {
      const set = dataSubs.get(id)
      if (set) for (const cb of set) cb(bytes)
      else heldData.set(id, [...(heldData.get(id) ?? []), bytes])
    },
    exit(id, code) {
      const set = exitSubs.get(id)
      if (set) for (const cb of set) cb(code)
      else heldExit.set(id, code)
    },
    onData(id, cb) {
      const off = subscribe(dataSubs, id, cb)
      const held = heldData.get(id)
      heldData.delete(id)
      for (const b of held ?? []) cb(b)
      return off
    },
    onExit(id, cb) {
      const off = subscribe(exitSubs, id, cb)
      const held = heldExit.get(id)
      heldExit.delete(id)
      if (held !== undefined) cb(held)
      return off
    },
    forget(id) {
      heldData.delete(id)
      heldExit.delete(id)
      dataSubs.delete(id)
      exitSubs.delete(id)
    },
  }
}

export function decodeBase64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

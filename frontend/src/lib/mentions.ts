/**
 * Mentions live inside a message body as `@[Name](user-id)` (shared by every client; see
 * the fase 5 spec). The name is what the author saw; views show the current name by id.
 */

export type Segment = { kind: 'text'; text: string } | { kind: 'mention'; name: string; userId: string }

const TOKEN = /@\[([^\]\n]+)\]\(([^)\s]+)\)/g

export function mentionToken(name: string, userId: string): string {
  const clean = name.replace(/[[\]()]/g, '').replace(/\s+/g, ' ').trim()
  return `@[${clean}](${userId})`
}

export function parseMentions(body: string): Segment[] {
  const out: Segment[] = []
  let last = 0
  for (const m of body.matchAll(TOKEN)) {
    const at = m.index ?? 0
    if (at > last) out.push({ kind: 'text', text: body.slice(last, at) })
    out.push({ kind: 'mention', name: m[1], userId: m[2] })
    last = at + m[0].length
  }
  if (last < body.length) out.push({ kind: 'text', text: body.slice(last) })
  return out
}

export function mentionsUser(body: string, userId: string): boolean {
  for (const m of body.matchAll(TOKEN)) if (m[2] === userId) return true
  return false
}

/** The `@query` being typed right before `caret`, if any: `@` at the start or after
 * whitespace, followed by no whitespace. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret)
  const m = /(^|\s)@([^\s@]*)$/.exec(before)
  if (!m) return null
  return { start: before.length - m[2].length - 1, query: m[2] }
}

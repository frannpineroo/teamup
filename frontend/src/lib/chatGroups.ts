import type { Message } from '../types'

const GROUP_GAP_MS = 5 * 60_000

/** Whether msg opens a new group (name and time shown): first message, another author, or
 * 5 minutes or more after the previous one. */
export function startsGroup(prev: Message | undefined, msg: Message): boolean {
  if (!prev || prev.authorId !== msg.authorId) return true
  return Date.parse(msg.at) - Date.parse(prev.at) >= GROUP_GAP_MS
}

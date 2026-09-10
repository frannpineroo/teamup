import type { ActivityEvent, ChatSession, TeamLicense } from '../types'

export function canViewAllChats(license: TeamLicense): boolean {
  return license.kind === 'enterprise'
}

export function canSeeChat(session: ChatSession, userId: string, license: TeamLicense): boolean {
  if (canViewAllChats(license)) return true
  return session.ownerId === userId || session.watcherIds.includes(userId)
}

export function visibleChats(
  chats: ChatSession[],
  userId: string,
  license: TeamLicense,
): ChatSession[] {
  return chats.filter((session) => canSeeChat(session, userId, license))
}

export function isWorkEvent(event: ActivityEvent): boolean {
  const text = event.text.toLowerCase()
  return !text.includes(' in chat') && !text.includes('replied in chat')
}

export function isOnline(state: string): boolean {
  return state === 'active' || state === 'working' || state === 'review'
}

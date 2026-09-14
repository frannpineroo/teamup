/**
 * Thread visibility, mirroring the rule in `shared/entities.md`.
 *
 * The server is authoritative: it filters snapshots and rejects writes. This copy exists
 * only so the UI does not render an affordance the server will refuse, and so the mock
 * client can behave like the real one. Never treat it as a security boundary — the
 * prototype's mistake was doing exactly that.
 */

import type { Entities, Id, LicenseKind, OrgRole, Thread, WorkEvent } from './types'

export type Viewer = {
  userId: Id
  orgRole: OrgRole
  licenseKind: LicenseKind
  isWorkspaceMember: boolean
}

export function canSeeThread(entities: Entities, thread: Thread, viewer: Viewer): boolean {
  if (thread.visibility === 'org') return true
  if (thread.visibility === 'team' && viewer.isWorkspaceMember) return true

  const participants = entities.participantsByThread[thread.id] ?? []
  if (participants.some((p) => p.actorId === viewer.userId)) return true

  // An enterprise licence buys audit reach for org administrators, not a company-wide
  // window into every private conversation.
  if (viewer.licenseKind === 'enterprise' && (viewer.orgRole === 'owner' || viewer.orgRole === 'admin')) {
    return true
  }
  return false
}

export function visibleThreadIds(entities: Entities, viewer: Viewer, kind?: Thread['kind']): Id[] {
  return Object.values(entities.threads)
    .filter((t) => (kind ? t.kind === kind : true))
    .filter((t) => canSeeThread(entities, t, viewer))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((t) => t.id)
}

export function viewerFor(entities: Entities, userId: Id): Viewer {
  const membership = entities.orgMemberships.find((m) => m.userId === userId)
  return {
    userId,
    orgRole: membership?.role ?? 'guest',
    licenseKind: entities.org.licenseKind,
    isWorkspaceMember: entities.workspaceMemberIds.includes(userId),
  }
}

/** Chat chatter is noise in the work feed; the activity views only want real work. */
export function isWorkEvent(event: WorkEvent): boolean {
  return !event.verb.startsWith('message.') && !event.verb.startsWith('thread.')
}

export function isOnline(state: string): boolean {
  return state === 'active' || state === 'working' || state === 'review'
}

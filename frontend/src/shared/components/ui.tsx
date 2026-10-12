import type { ReactNode } from 'react'
import type { Member, TaskStatus, Unread } from '../../types'
import { displayName, statusLabel } from '../../lib/names'
import { Button } from './Button'

export function Avatar({ member, large }: { member: Member; large?: boolean }) {
  return (
    <span className={`av${member.kind === 'agent' ? ' agent' : ''}${large ? ' lg' : ''}`}>
      {member.initials}
    </span>
  )
}

export function Presence({ member }: { member: Member }) {
  const live = member.state === 'active' || member.state === 'working' || member.state === 'review'
  const away = member.state === 'away' || member.state === 'paused'
  const cls =
    member.kind === 'agent'
      ? 'dot agent'
      : member.state === 'working'
        ? 'dot live working'
        : live
          ? 'dot live'
          : away
            ? 'dot away'
            : 'dot'
  return <i className={cls} role="img" aria-label={member.state} />
}

export function Bar({ value }: { value: number }) {
  return (
    <span className="bar" title={`${value}%`}>
      <i style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </span>
  )
}

export function MemberChip({
  member,
  onClick,
}: {
  member: Member
  onClick?: () => void
}) {
  return (
    <Button size="sm" icon={<Avatar member={member} />} onClick={onClick}>
      {displayName(member)}
    </Button>
  )
}

export const icons = {
  refresh: (
    <svg viewBox="0 0 16 16">
      <path d="M12.5 6.5A4.6 4.6 0 0 0 4 5.2M3.5 9.5A4.6 4.6 0 0 0 12 10.8M4 2.6v2.8h2.8M12 13.4v-2.8H9.2" />
    </svg>
  ),
  chevron: (
    <svg viewBox="0 0 16 16">
      <path d="M4.5 6.5L8 10l3.5-3.5" />
    </svg>
  ),
  review: (
    <svg viewBox="0 0 16 16">
      <circle cx="4.5" cy="4" r="1.5" />
      <circle cx="4.5" cy="12" r="1.5" />
      <circle cx="11.5" cy="12" r="1.5" />
      <path d="M4.5 5.5v5M11.5 10.5V7.5a2 2 0 0 0-2-2H7.5M8.8 4.2L7.5 5.5l1.3 1.3" />
    </svg>
  ),
  desk: (
    <svg viewBox="0 0 16 16">
      <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
      <path d="M5 6.5l2 1.5-2 1.5M8.5 10h2.5" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 16 16">
      <circle cx="8" cy="8" r="2" />
      <path d="M8 2.5v1.6M8 11.9v1.6M2.5 8h1.6M11.9 8h1.6M4.1 4.1l1.1 1.1M10.8 10.8l1.1 1.1M4.1 11.9l1.1-1.1M10.8 5.2l1.1-1.1" />
    </svg>
  ),
  overview: (
    <svg viewBox="0 0 16 16">
      <circle cx="8" cy="8" r="5.2" />
      <path d="M8 4.8v3.2l2 1.2" />
    </svg>
  ),
  tasks: (
    <svg viewBox="0 0 16 16">
      <path d="M3.5 4.5h9M3.5 8h9M3.5 11.5h6" />
    </svg>
  ),
  panel: (
    <svg viewBox="0 0 16 16">
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M10 3v10" />
    </svg>
  ),
  team: (
    <svg viewBox="0 0 16 16">
      <circle cx="6" cy="6.2" r="2" />
      <circle cx="10.4" cy="6.6" r="1.6" />
      <path d="M3.2 12.2c.4-2 1.8-3 2.8-3s2.4 1 2.8 3M9 9.4c1 0 2.2.7 2.7 2.4" />
    </svg>
  ),
  database: (
    <svg viewBox="0 0 16 16">
      <ellipse cx="8" cy="4" rx="5" ry="2" />
      <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
    </svg>
  ),
  chat: (
    <svg viewBox="0 0 16 16">
      <path d="M3.2 3.6h9.6v7.2H7.4L4.2 13V10.8H3.2z" />
    </svg>
  ),
}

export function TestMark({ status }: { status: string }) {
  if (status === 'pass') return <span className="mute">pass</span>
  if (status === 'fail') return <span className="mute">fail</span>
  if (status === 'running') return <span className="mute">running</span>
  return <span className="mute">queued</span>
}

const STATUS_ICON: Record<TaskStatus, ReactNode> = {
  backlog: <circle cx="8" cy="8" r="5.5" strokeDasharray="2.4 2.4" />,
  in_progress: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 4.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" stroke="none" />
    </>
  ),
  review: (
    <>
      <path d="M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8z" />
      <circle cx="8" cy="8" r="1.7" />
    </>
  ),
  completed: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M5.4 8.2l1.8 1.8 3.4-3.6" />
    </>
  ),
}

/** Task status as icon + text. The tone (`data-status`) only reinforces it. */
export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span className="status" data-status={status}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {STATUS_ICON[status]}
      </svg>
      {statusLabel(status)}
    </span>
  )
}

/** Unread count for a conversation, or `@` when one of those messages mentions the viewer. */
export function UnreadBadge({ unread }: { unread: Unread | undefined }) {
  if (!unread || unread.count === 0) return null
  if (unread.mentioned) {
    return (
      <span className="badge mention" aria-label={`${unread.count} unread, mentions you`}>
        @
      </span>
    )
  }
  return (
    <span className="badge" aria-label={`${unread.count} unread`}>
      {unread.count}
    </span>
  )
}

import type { Member } from '../types'
import { displayName } from '../lib/names'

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
  const cls = member.kind === 'agent' ? 'dot agent' : live ? 'dot live' : away ? 'dot away' : 'dot'
  return <i className={cls} aria-hidden />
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
    <button className="chip" onClick={onClick} type="button">
      <Avatar member={member} />
      {displayName(member)}
    </button>
  )
}

export const icons = {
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
  project: (
    <svg viewBox="0 0 16 16">
      <path d="M3 4.2h4.2l1.2 1.4H13v6.2H3z" />
    </svg>
  ),
  team: (
    <svg viewBox="0 0 16 16">
      <circle cx="6" cy="6.2" r="2" />
      <circle cx="10.4" cy="6.6" r="1.6" />
      <path d="M3.2 12.2c.4-2 1.8-3 2.8-3s2.4 1 2.8 3M9 9.4c1 0 2.2.7 2.7 2.4" />
    </svg>
  ),
  activity: (
    <svg viewBox="0 0 16 16">
      <path d="M2.5 8h2.4l1.4-3.4 2.4 6.8 1.5-3.4H13.5" />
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

import type { Member, TaskStatus } from '../types'

export function displayName(member: Member): string {
  if (member.kind === 'agent' && member.label) {
    return `${member.name} — ${member.label}`
  }
  return member.name
}

export function memberCaption(member: Member): string {
  if (member.kind === 'agent') {
    return [member.provider, member.model].filter(Boolean).join(' · ')
  }
  return member.title ?? 'Teammate'
}

export function statusLabel(status: TaskStatus): string {
  switch (status) {
    case 'backlog':
      return 'Backlog'
    case 'in_progress':
      return 'In progress'
    case 'review':
      return 'Review'
    case 'completed':
      return 'Completed'
  }
}

export function relativeTime(iso: string, now = Date.now()): string {
  const delta = Math.max(0, now - new Date(iso).getTime())
  const sec = Math.floor(delta / 1000)
  if (sec < 8) return 'just now'
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h`
  return `${Math.floor(hr / 24)}d`
}

export function nid(): string {
  return Math.random().toString(36).slice(2, 9)
}

export function nowIso(): string {
  return new Date().toISOString()
}

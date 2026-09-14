import type { ActivityEvent } from '../types'

export function isWorkEvent(event: ActivityEvent): boolean {
  const text = event.text.toLowerCase()
  return !text.includes(' in chat') && !text.includes('replied in chat')
}

export function isOnline(state: string): boolean {
  return state === 'active' || state === 'working' || state === 'review'
}

import type { GitSync } from '../client/types'
import type { GitBusy } from '../store/gitActions'

export type GitActionId = 'commit' | 'commit-push' | 'push' | 'publish' | 'open-pr' | 'pull' | 'fetch'
/** reason is '' when the action can run, else why it cannot. */
export type GitMenuItem = { id: GitActionId; label: string; reason: string }
export type GitMenuInput = { picked: number; message: string; sync: GitSync | null; busy: GitBusy; openPr?: { reason: string } }

const LABELS: Record<GitActionId, string> = {
  commit: 'Commit',
  'commit-push': 'Commit & Push',
  push: 'Push',
  publish: 'Publish branch',
  'open-pr': 'Open PR',
  pull: 'Pull',
  fetch: 'Fetch',
}

/** The Git panel's split button: the suggested action and the grouped menu. */
export function gitMenu({ picked, message, sync, busy, openPr }: GitMenuInput): { suggested: GitMenuItem; groups: GitMenuItem[][] } {
  const noRemote = !sync?.hasRemote
  const detached = Boolean(sync?.detached)
  const upstream = sync?.upstream ?? ''
  const remote = noRemote ? 'No remote' : detached ? 'Switch to a branch first' : ''
  const commit = picked === 0 ? 'Nothing to commit' : message.trim() === '' ? 'Write a message' : ''
  const why: Record<GitActionId, string> = {
    commit,
    'commit-push': commit || remote,
    push: remote || (!upstream ? 'No upstream' : sync!.ahead === 0 ? 'Nothing to push' : ''),
    publish: remote || (upstream ? 'Already published' : ''),
    'open-pr': openPr?.reason ?? '',
    pull: remote || (!upstream ? 'No upstream' : sync!.behind === 0 ? 'Up to date' : ''),
    fetch: noRemote ? 'No remote' : '',
  }
  const item = (id: GitActionId): GitMenuItem => ({ id, label: LABELS[id], reason: busy ? 'Another git action is running' : why[id] })
  const groups = [
    [item('commit'), item('commit-push')],
    [item('push'), item('publish'), ...(openPr ? [item('open-pr')] : [])],
    [item('pull'), item('fetch')],
  ]
  const order: GitActionId[] = ['commit', 'push', 'publish', 'pull']
  const suggested = order.map(item).find((i) => i.reason === '') ?? item('fetch')
  return { suggested, groups }
}

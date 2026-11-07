import { useState } from 'react'
import { displayName } from '../../lib/names'
import { teamWorktrees, WORKTREE_STATUS, type TeamWorktree } from '../../lib/worktrees'
import { terminal } from '../../store/terminal'
import { useWorktrees } from '../../store/worktrees'
import { useDomain } from '../../store/workspace'
import { Button } from './Button'
import { Avatar } from './ui'
import { NewWorktreeDialog } from './WorktreeDialogs'

/** Who works where, from presence: only those connected. Teammates' worktrees live on their
 * machines, so their rows are read-only; mine open like in the sidebar. */
export function TeamWorktrees() {
  const { workspace, index, currentUserId } = useDomain()
  const mine = useWorktrees()
  const [creating, setCreating] = useState(false)
  const rows = teamWorktrees(workspace.members)

  const content = (row: TeamWorktree) => {
    const task = row.taskId ? index.tasksById.get(row.taskId) : undefined
    return (
      <>
        <Avatar member={row.member} />
        <span className="team-worktree-name">{task ? `#${task.seq} ${task.title}` : row.name}</span>
        <span className="mute">{displayName(row.member)}</span>
        {row.branch && <span className="mute team-worktree-branch">{row.branch}</span>}
        {row.sameTask && <span className="mute">Same task</span>}
        <span className="mute">{WORKTREE_STATUS[row.status]}</span>
      </>
    )
  }

  /** The presence row names a worktree of this device; opening it is the sidebar's click. */
  const open = (row: TeamWorktree) => {
    const worktree = mine.find((w) => w.name === row.name && w.branch === row.branch)
    if (!worktree) return
    const tab = terminal.getState().tabs.find((t) => t.worktree === worktree.path)
    if (tab) terminal.select(tab.id)
    else {
      terminal.selectWorktree(worktree.path)
      terminal.revealDesk()
    }
  }

  return (
    <section className="overview-section" aria-label="Team worktrees">
      <div className="team-worktrees-head">
        <h2 className="section-head">Team worktrees</h2>
        <Button type="button" size="sm" onClick={() => setCreating(true)}>
          New worktree
        </Button>
      </div>
      {rows.length === 0 && <div className="empty">No worktrees yet.</div>}
      {rows.length > 0 && (
        <ul className="team-worktrees">
          {rows.map((row) => (
            <li key={`${row.member.id}\t${row.name}\t${row.branch}`}>
              {row.member.id === currentUserId ? (
                <button type="button" className="team-worktree" onClick={() => open(row)}>
                  {content(row)}
                </button>
              ) : (
                <div className="team-worktree">{content(row)}</div>
              )}
            </li>
          ))}
        </ul>
      )}
      {creating && <NewWorktreeDialog onClose={() => setCreating(false)} />}
    </section>
  )
}

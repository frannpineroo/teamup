import { useEffect, useState } from 'react'
import { client } from '../../client'
import type { AgentClis } from '../../client/types'
import { pickUpTasks } from '../../lib/pickUp'
import { currentWorktree } from '../../store/worktrees'
import { terminal } from '../../store/terminal'
import { useDomain } from '../../store/workspace'
import { Button } from './Button'
import { WorkOnThis } from './WorkOnThis'
import { icons } from './ui'

export function DeskEmpty() {
  const { workspace, index, currentUserId, openTask } = useDomain()
  const [clis, setClis] = useState<AgentClis | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      if (!await client.terminal.supported().catch(() => false)) return
      const detected = await client.terminal.clis().catch(() => ({ clis: [], failed: true }))
      if (live) setClis(detected)
    })()
    return () => { live = false }
  }, [])
  const installed = clis?.clis.filter((cli) => cli.installed) ?? []
  const tasks = pickUpTasks(workspace.tasks, index.prsById, currentUserId)
  return (
    <div className="desk-empty">
      <span className="desk-empty-icon icon" aria-hidden>
        {icons.terminal}
      </span>
      <h1>Open a terminal</h1>
      <p className="desk-empty-subtitle">Start an agent CLI or a shell in this project.</p>
      <div className="desk-cli-actions">
        {installed.map((cli, i) => (
          <Button
            key={cli.id}
            variant={i === 0 ? 'primary' : 'default'}
            onClick={() => void terminal.openTab(cli.id, 80, 24, undefined, undefined, currentWorktree())}
          >
            {cli.name}
          </Button>
        ))}
        {clis && <Button onClick={() => void terminal.openTab('', 80, 24, undefined, undefined, currentWorktree())}>Shell</Button>}
      </div>
      {tasks.length > 0 && (
        <section className="desk-pickup" aria-label="Pick up a task">
          <h2 className="section-head">Pick up a task</h2>
          {tasks.map((task) => (
            <div className="row" key={task.id} tabIndex={0}>
              <i className={`state-icon ${task.status}`} aria-hidden />
              <button className="desk-task" onClick={() => openTask(task.id)}>
                <span className="mute">#{task.seq}</span> {task.title}
              </button>
              <WorkOnThis task={task} className="row-action" />
            </div>
          ))}
        </section>
      )}
    </div>
  )
}

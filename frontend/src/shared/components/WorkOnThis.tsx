import { useEffect, useRef, useState } from 'react'
import { client } from '../../client'
import { displayName } from '../../lib/names'
import { worksOn } from '../../lib/worktrees'
import { useWorkOnTask } from '../../store/workOnTask'
import { useWorkspace } from '../../store/workspace'
import type { Task } from '../../types'
import { CliMenu } from './CliMenu'
import { Dialog } from './Dialog'
import { Avatar } from './ui'
import { Button } from './Button'

/** Takes the task and opens a terminal tab for it with the picked CLI, in its own worktree.
 * Its owner shows as working on the task while that tab lives. */
export function WorkOnThis({ task, className }: { task: Task; className?: string }) {
  const [supported, setSupported] = useState(false)
  const [menu, setMenu] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const work = useWorkOnTask(task)
  useEffect(() => {
    let live = true
    void client.terminal.supported().then(
      (ok) => live && setSupported(ok),
      () => {},
    )
    return () => {
      live = false
    }
  }, [])
  if (!supported) return null
  return (
    <span className="work-on-this">
      <Button
        ref={button}
        className={className}
        size="sm"
        aria-haspopup="menu"
        aria-expanded={menu}
        disabled={work.busy}
        onClick={() => setMenu(!menu)}
      >
        {work.busy ? 'Preparing…' : 'Work on this'}
      </Button>
      {menu && button.current && (
        <CliMenu
          anchor={button.current}
          onClose={() => setMenu(false)}
          onPick={(cli) => {
            setMenu(false)
            void work.start(cli)
          }}
        />
      )}
      {work.error && (
        <span className="work-error" role="alert">
          <span>{work.error.message}</span>
          <Button type="button" onClick={() => void work.retry()}>
            Retry
          </Button>
          <Button type="button" onClick={work.dismiss}>
            Cancel
          </Button>
        </span>
      )}
      {work.warning && <WorkWarningDialog work={work} />}
    </span>
  )
}

/** A teammate has a worktree for this task. It never blocks: going ahead joins them. */
export function WorkWarningDialog({ work, onDone }: { work: ReturnType<typeof useWorkOnTask>; onDone?: () => void }) {
  const warning = work.warning
  if (!warning) return null
  return (
    <Dialog label="Someone is already on this task" onClose={work.cancelWarning}>
      <div className="modal-body">
        <p>{`${warning.name} is already working on #${warning.seq} in a worktree (${warning.branch}). You can go ahead; you will join as an assignee.`}</p>
        <div className="composer-row">
          <Button type="button" onClick={work.cancelWarning}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => {
              void work.proceed().then((opened) => opened && onDone?.())
            }}
          >
            Create my worktree
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

/** Teammates (and the viewer) whose presence says they work on this task right now. */
export function WorkingOnThis({ taskId }: { taskId: string }) {
  const { workspace } = useWorkspace()
  const working = workspace.members.filter((m) => worksOn(m, taskId))
  if (working.length === 0) return null
  return (
    <section className="block working-on-this">
      {working.map((m) => {
        const cli = m.activity.split(' with ')[1]
        return (
          <div key={m.id} className="working-row">
            <Avatar member={m} />
            <span>{`${displayName(m)} is working on this${cli ? ` with ${cli}` : ''}`}</span>
          </div>
        )
      })}
    </section>
  )
}

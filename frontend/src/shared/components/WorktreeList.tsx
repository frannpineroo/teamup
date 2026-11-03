import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Worktree } from '../../client/types'
import { isAgentTab, worktreeDetail, worktreeDone } from '../../lib/worktrees'
import { terminal, useTerminal } from '../../store/terminal'
import { useWorktrees } from '../../store/worktrees'
import { useDomain } from '../../store/workspace'
import { Button } from './Button'
import { SideSection } from './SideSection'
import { icons } from './ui'
import { LinkWorktreeDialog, NewWorktreeDialog, RenameWorktreeDialog, useRemoveWorktree } from './WorktreeDialogs'

type Dialogs = { kind: 'new' } | { kind: 'rename' | 'link'; worktree: Worktree } | null

/** Rename, link and remove, on <body> so the sidebar's scrolling cannot clip it. */
function WorktreeMenu({ worktree, onRename, onLink, onRemove }: { worktree: Worktree; onRename(): void; onLink?: () => void; onRemove(): void }) {
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ top: 0, left: 0 })
  useLayoutEffect(() => {
    const r = button.current?.getBoundingClientRect()
    if (open && r) setPosition({ top: r.bottom + 4, left: r.left })
  }, [open])
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [open])
  return (
    <>
      <Button
        ref={button}
        type="button"
        variant="ghost"
        size="sm"
        iconOnly
        className="side-row-more"
        aria-label={`Actions for ${worktree.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        icon={icons.more}
        onClick={(e) => {
          e.stopPropagation()
          setOpen(!open)
        }}
      />
      {open &&
        createPortal(
          <div className="menu-pop" role="menu" style={{ position: 'fixed', ...position }}>
            <button type="button" role="menuitem" onClick={onRename}>
              Rename
            </button>
            {onLink && (
              <button type="button" role="menuitem" onClick={onLink}>
                Link to task
              </button>
            )}
            <button type="button" role="menuitem" onClick={onRemove}>
              Remove
            </button>
          </div>,
          document.body,
        )}
    </>
  )
}

/** The Desk sidebar's worktrees, each with its terminals. The primary goes first. */
export function WorktreeList() {
  const { index } = useDomain()
  const list = useWorktrees()
  const tabs = useTerminal((s) => s.tabs)
  const activeId = useTerminal((s) => s.activeId)
  const [dialog, setDialog] = useState<Dialogs>(null)
  const remove = useRemoveWorktree()
  const close = () => setDialog(null)

  const openShell = (w: Worktree) => void terminal.openTab('', 80, 24, undefined, undefined, w.path)
  const elsewhere = tabs.filter((t) => !list.some((w) => w.path === t.worktree))

  return (
    <SideSection
      id="desk-worktrees"
      title="Worktrees"
      action={
        <Button type="button" variant="ghost" size="sm" iconOnly aria-label="New worktree" title="New worktree" icon={icons.plus} onClick={() => setDialog({ kind: 'new' })} />
      }
    >
      {list.map((w) => {
        const own = tabs.filter((t) => t.worktree === w.path)
        const task = w.taskId ? index.tasksById.get(w.taskId) : undefined
        const pr = task?.pr ? index.prsById.get(task.pr.id) : undefined
        const detail = worktreeDetail(w, task, w.name)
        return (
          <div key={w.path} role="group" aria-label={w.name} className="worktree-group">
            <div className="side-row">
              <button
                type="button"
                className="side-row-main worktree-main"
                onClick={() => (own[0] ? terminal.select(own[0].id) : openShell(w))}
              >
                <span className="worktree-name">
                  <b>{w.name}</b>
                  {w.main && <span className="mute worktree-tag">primary</span>}
                  {own.some(isAgentTab) && <i className="dot live" role="img" aria-label="Agent working" />}
                </span>
                {detail && <span className="mute worktree-detail">{detail}</span>}
              </button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                iconOnly
                className="side-row-more"
                aria-label={`New terminal in ${w.name}`}
                icon={icons.plus}
                onClick={() => openShell(w)}
              />
              {!w.main && (
                <WorktreeMenu
                  worktree={w}
                  onRename={() => setDialog({ kind: 'rename', worktree: w })}
                  onLink={w.taskId ? undefined : () => setDialog({ kind: 'link', worktree: w })}
                  onRemove={() => remove.request(w)}
                />
              )}
            </div>
            {!w.main && worktreeDone(task, pr?.state) && (
              <button type="button" className="row worktree-done" onClick={() => remove.request(w)}>
                Task done · Remove worktree?
              </button>
            )}
            {own.map((tab) => (
              <button key={tab.id} type="button" className={tab.id === activeId ? 'row worktree-tab on' : 'row worktree-tab'} onClick={() => terminal.select(tab.id)}>
                {icons.terminal}
                <span className="side-row-label">{tab.name}</span>
              </button>
            ))}
          </div>
        )
      })}
      {elsewhere.map((tab) => (
        <button key={tab.id} type="button" className="row" onClick={() => terminal.select(tab.id)}>
          {icons.terminal}
          <span className="side-row-label">{tab.name}</span>
        </button>
      ))}
      {dialog?.kind === 'new' && <NewWorktreeDialog onClose={close} />}
      {dialog?.kind === 'rename' && <RenameWorktreeDialog worktree={dialog.worktree} onClose={close} />}
      {dialog?.kind === 'link' && <LinkWorktreeDialog worktree={dialog.worktree} onClose={close} />}
      {remove.dialog}
    </SideSection>
  )
}

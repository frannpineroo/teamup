import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { client } from '../../client'
import type { GitBranchRef, GitSync } from '../../client/types'
import type { GitBusy } from '../../store/gitActions'

/** The branch button in Project's header. Opening it fetches origin (when there is one),
 * then lists local branches, origin's branches and "New branch…". */
export function BranchPicker({
  branch,
  sync,
  busy,
  onCheckout,
  onCreate,
  onFetch,
}: {
  branch: string
  sync: GitSync | null
  busy: GitBusy
  onCheckout(name: string): void
  onCreate(name: string): void
  /** Fetches origin through the git actions, so sync and busy follow it. */
  onFetch(): Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [branches, setBranches] = useState<GitBranchRef[] | null>(null)
  const [fetchFailed, setFetchFailed] = useState(false)
  const [filter, setFilter] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const detached = Boolean(sync?.detached)
  const fetchRef = useRef(onFetch)
  fetchRef.current = onFetch

  useEffect(() => {
    if (!open) return
    let live = true
    setBranches(null)
    setFetchFailed(false)
    void (async () => {
      if (sync?.hasRemote) {
        if (!(await fetchRef.current()) && live) setFetchFailed(true)
      }
      const list = await client.git.allBranches().catch(() => [] as GitBranchRef[])
      if (live) setBranches(list)
    })()
    return () => {
      live = false
    }
  }, [open, sync?.hasRemote])

  const close = () => {
    setOpen(false)
    setFilter('')
    setCreating(false)
    setName('')
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }
  const pick = (b: GitBranchRef) => {
    close()
    if (!b.current) onCheckout(b.name)
  }
  const shown = (branches ?? []).filter((b) => b.name.toLowerCase().includes(filter.trim().toLowerCase()))

  return (
    <div className="branch-picker">
      <button className="branch" type="button" aria-haspopup="menu" aria-expanded={open} disabled={Boolean(busy)} onClick={() => (open ? close() : setOpen(true))}>
        {detached ? `Detached at ${branch}` : branch}
      </button>
      {open && (
        <div className="branch-menu" role="menu" aria-label="Branches" onKeyDown={onKeyDown}>
          {fetchFailed && <p className="branch-warn">Could not reach origin; showing what is known locally</p>}
          <input autoFocus placeholder="Filter branches" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {!branches && <p className="mute">Loading branches…</p>}
          {shown.map((b) => (
            <button key={b.name} type="button" role="menuitem" className={`menu-item${b.current ? ' on' : b.remote ? ' remote' : ''}`} onClick={() => pick(b)}>
              <span>{b.name}</span>
              {b.remote && <span className="mute">remote</span>}
            </button>
          ))}
          {creating ? (
            <input
              autoFocus
              placeholder="Branch name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && name.trim()) {
                  const n = name.trim()
                  close()
                  onCreate(n)
                }
              }}
            />
          ) : (
            <button type="button" role="menuitem" className="branch-new" onClick={() => setCreating(true)}>
              New branch…
            </button>
          )}
        </div>
      )}
    </div>
  )
}

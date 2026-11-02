import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { client } from '../../client'
import type { AgentClis, FolderInfo, RecentWorkspace, SessionWorkspace } from '../../client/types'
import { useWorkspacesWithUnseen } from '../../store/assignments'
import { useSession } from '../../store/session'
import { terminal } from '../../store/terminal'
import { explain } from './LinkRepo'
import { ChooseProjectDialog, NewProjectDialog } from './ProjectDialogs'
import { Button } from './Button'
import { PendingInvitations } from './PendingInvitations'

type Action = 'open' | 'clone' | 'join'
type Dialogs =
  | { kind: 'new'; initial?: { name?: string; repoUrl?: string }; root?: string }
  | { kind: 'choose'; ids: string[]; root: string }
  | null

const folderName = (root: string) => root.split(/[\\/]/).filter(Boolean).pop() ?? ''

/** Start: the VS Code-style welcome page. New terminals, project actions and Recent. It is
 * Home with no project, and Desk inside one when no terminal is open. */
export function Start() {
  const { session, openProject, refresh, notice, clearNotice } = useSession()
  const withNew = useWorkspacesWithUnseen()
  const [recent, setRecent] = useState<RecentWorkspace[]>([])
  const [busy, setBusy] = useState<Action | null>(null)
  const busyRef = useRef(false)
  const [errors, setErrors] = useState<Partial<Record<Action, string>>>({})
  const [dialog, setDialog] = useState<Dialogs>(null)
  const [cloneUrl, setCloneUrl] = useState('')
  const [showClone, setShowClone] = useState(false)
  const [showJoin, setShowJoin] = useState(false)
  const [token, setToken] = useState('')

  const [clis, setClis] = useState<AgentClis | null>(null)

  useEffect(() => {
    client.projects.recent().then(setRecent, () => setRecent([]))
  }, [])

  useEffect(() => {
    let live = true
    void (async () => {
      if (!(await client.terminal.supported().catch(() => false))) return
      const result = await client.terminal.clis().catch(() => ({ clis: [], failed: true }))
      if (live) setClis(result)
    })()
    return () => {
      live = false
    }
  }, [])

  const detectAgain = () => void client.terminal.clis(true).then(setClis, () => setClis({ clis: [], failed: true }))

  const rows = useMemo(() => {
    const byId = new Map(session.workspaces.map((w) => [w.id, w]))
    const seen = new Set<string>()
    const out: { ws: SessionWorkspace; where: string }[] = []
    for (const r of recent) {
      const ws = byId.get(r.workspaceId)
      if (!ws || seen.has(ws.id)) continue
      seen.add(ws.id)
      out.push({ ws, where: r.missing ? 'Folder not found' : r.displayPath })
    }
    const rest = session.workspaces.filter((w) => !seen.has(w.id)).sort((a, b) => a.name.localeCompare(b.name))
    for (const ws of rest) out.push({ ws, where: 'Not on this computer' })
    return out
  }, [recent, session.workspaces])

  async function run(action: Action, fn: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(action)
    setErrors((e) => ({ ...e, [action]: undefined }))
    try {
      await fn()
    } catch (err) {
      setErrors((e) => ({ ...e, [action]: action === 'join' ? (err instanceof Error ? err.message : 'That did not work.') : explain(err) }))
    } finally {
      busyRef.current = false
      setBusy(null)
    }
  }

  async function openLinked(id: string, root: string) {
    await client.projects.link(id, root)
    openProject(id)
  }

  function route(info: FolderInfo) {
    if (info.matches.length === 1) return openLinked(info.matches[0], info.root)
    if (info.matches.length > 1) {
      setDialog({ kind: 'choose', ids: info.matches, root: info.root })
      return Promise.resolve()
    }
    setDialog({ kind: 'new', initial: { name: folderName(info.root), repoUrl: info.remoteUrl }, root: info.root })
    return Promise.resolve()
  }

  const openFolder = () =>
    run('open', async () => {
      const picked = await client.git.pickFolder()
      if (picked) await route(await client.projects.inspectFolder(picked))
    })

  const cloneRepo = (e: FormEvent) => {
    e.preventDefault()
    if (!cloneUrl.trim()) return
    void run('clone', async () => {
      const parent = await client.git.pickFolder()
      if (parent) await route(await client.projects.cloneTo(cloneUrl.trim(), parent))
    })
  }

  const join = (e: FormEvent) => {
    e.preventDefault()
    if (!token.trim()) return
    void run('join', async () => {
      const { workspace } = await client.acceptInvitation(token.trim())
      await refresh()
      openProject(workspace.id)
    })
  }

  return (
    <div className="start">
      {notice && (
        <div className="start-notice" role="status">
          {notice}
          <Button type="button" onClick={clearNotice}>
            Dismiss
          </Button>
        </div>
      )}
      <div className="start-cols">
        <section className="start-main" aria-label="Start">
          <h2 className="start-heading">Start</h2>
          {clis && (
            <>
              {clis.clis
                .filter((c) => c.installed)
                .map((c) => (
                  <button key={c.id} className="start-action" type="button" onClick={() => void terminal.openTab(c.id)}>
                    New {c.name} terminal
                  </button>
                ))}
              <button className="start-action" type="button" onClick={() => void terminal.openTab('')}>
                New shell
              </button>
              {clis.clis
                .filter((c) => !c.installed)
                .map((c) => (
                  <button key={c.id} className="start-action start-missing" type="button" onClick={() => void terminal.openTab(c.id)}>
                    {c.name}
                    <span className="mute">Not installed · opens the install command</span>
                  </button>
                ))}
              <button className="start-action start-refresh" type="button" onClick={detectAgain}>
                Detect again
              </button>
              <hr />
            </>
          )}
          <button className="start-action" type="button" disabled={busy !== null} onClick={() => setDialog({ kind: 'new' })}>
            New project…
          </button>
          <button className="start-action button primary" type="button" disabled={busy !== null} onClick={() => void openFolder()}>
            Open folder…
          </button>
          {errors.open && <p className="form-error" role="alert">{errors.open}</p>}
          <button className="start-action" type="button" disabled={busy !== null} onClick={() => setShowClone(!showClone)}>
            Clone from Git URL…
          </button>
          {showClone && (
            <form className="admin-form" onSubmit={cloneRepo}>
              <label>
                Git URL
                <input value={cloneUrl} onChange={(e) => setCloneUrl(e.target.value)} />
              </label>
              <Button type="submit" disabled={busy !== null || !cloneUrl.trim()}>
                {busy === 'clone' ? 'Cloning…' : 'Clone'}
              </Button>
            </form>
          )}
          {errors.clone && <p className="form-error" role="alert">{errors.clone}</p>}
          <button className="start-action" type="button" disabled={busy !== null} onClick={() => setShowJoin(!showJoin)}>
            Join with invitation…
          </button>
          {showJoin && (
            <form className="admin-form" onSubmit={join}>
              <label>
                Invitation token
                <input value={token} onChange={(e) => setToken(e.target.value)} />
              </label>
              <Button type="submit" disabled={busy !== null || !token.trim()}>
                Join
              </Button>
            </form>
          )}
          {errors.join && <p className="form-error" role="alert">{errors.join}</p>}
        </section>
        <div className="start-side">
          <PendingInvitations />
          <section className="start-recent">
            <h2>Recent</h2>
            {rows.length === 0 ? (
              <p className="mute">No projects yet</p>
            ) : (
              <ul aria-label="Recent">
                {rows.map(({ ws, where }) => (
                  <li key={ws.id}>
                    <button
                      type="button"
                      className="start-project"
                      aria-label={withNew.has(ws.id) ? `${ws.name} ${where}, new tasks for you` : undefined}
                      onClick={() => openProject(ws.id)}
                    >
                      <b>
                        {ws.name}
                        {withNew.has(ws.id) && <i className="new-dot" aria-hidden />}
                      </b>
                      <span className="mute">{where}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
      {dialog?.kind === 'new' && (
        <NewProjectDialog
          initial={dialog.initial}
          onClose={() => setDialog(null)}
          onCreated={async (ws) => {
            if (dialog.root) await client.projects.link(ws.id, dialog.root)
            await refresh()
            setDialog(null)
            openProject(ws.id)
          }}
        />
      )}
      {dialog?.kind === 'choose' && (
        <ChooseProjectDialog
          projects={session.workspaces.filter((w) => dialog.ids.includes(w.id))}
          onClose={() => setDialog(null)}
          onChoose={(id) => {
            const root = dialog.root
            setDialog(null)
            void run('open', () => openLinked(id, root))
          }}
        />
      )}
    </div>
  )
}

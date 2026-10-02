import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { client } from '../client'
import type { FolderInfo, RecentWorkspace, SessionWorkspace } from '../client/types'
import { ChooseProjectDialog, NewProjectDialog } from '../components/ProjectDialogs'
import { TerminalPanel } from '../components/TerminalPanel'
import { useSession } from '../store/session'
import { terminal } from '../store/terminal'
import { explain } from './LinkRepo'

type Action = 'open' | 'clone' | 'join'
type Dialogs =
  | { kind: 'new'; initial?: { name?: string; repoUrl?: string }; root?: string }
  | { kind: 'choose'; ids: string[]; root: string }
  | null

const folderName = (root: string) => root.split(/[\\/]/).filter(Boolean).pop() ?? ''

/** Home: what opens after sign-in, like VS Code's welcome page. */
export function Home() {
  const { session, openProject, refresh, notice, clearNotice } = useSession()
  const [recent, setRecent] = useState<RecentWorkspace[]>([])
  const [busy, setBusy] = useState<Action | null>(null)
  const busyRef = useRef(false)
  const [errors, setErrors] = useState<Partial<Record<Action, string>>>({})
  const [dialog, setDialog] = useState<Dialogs>(null)
  const [cloneUrl, setCloneUrl] = useState('')
  const [showClone, setShowClone] = useState(false)
  const [showJoin, setShowJoin] = useState(false)
  const [token, setToken] = useState('')

  useEffect(() => {
    client.projects.recent().then(setRecent, () => setRecent([]))
  }, [])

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

  // A plain shell; with no open project it starts in the home folder.
  const openTerminal = () => {
    if (terminal.getState().tabs.some((t) => t.exited === null)) terminal.setMode('open')
    else void terminal.openTab('')
  }

  return (
    <div className="home">
      <header className="home-head">
        <strong>teamup</strong>
      </header>
      {notice && (
        <div className="home-notice" role="status">
          {notice}
          <button className="btn" type="button" onClick={clearNotice}>
            Dismiss
          </button>
        </div>
      )}
      <div className="home-cols">
        <section className="home-start" aria-label="Start">
          <h2>Start</h2>
          <button className="home-action" type="button" disabled={busy !== null} onClick={() => setDialog({ kind: 'new' })}>
            New project…
          </button>
          <button className="home-action" type="button" disabled={busy !== null} onClick={() => void openFolder()}>
            Open folder…
          </button>
          {errors.open && <p className="form-error" role="alert">{errors.open}</p>}
          <button className="home-action" type="button" disabled={busy !== null} onClick={() => setShowClone(!showClone)}>
            Clone from Git URL…
          </button>
          {showClone && (
            <form className="admin-form" onSubmit={cloneRepo}>
              <label>
                Git URL
                <input value={cloneUrl} onChange={(e) => setCloneUrl(e.target.value)} />
              </label>
              <button className="btn" type="submit" disabled={busy !== null || !cloneUrl.trim()}>
                {busy === 'clone' ? 'Cloning…' : 'Clone'}
              </button>
            </form>
          )}
          {errors.clone && <p className="form-error" role="alert">{errors.clone}</p>}
          <button className="home-action" type="button" disabled={busy !== null} onClick={() => setShowJoin(!showJoin)}>
            Join with invitation…
          </button>
          {showJoin && (
            <form className="admin-form" onSubmit={join}>
              <label>
                Invitation token
                <input value={token} onChange={(e) => setToken(e.target.value)} />
              </label>
              <button className="btn" type="submit" disabled={busy !== null || !token.trim()}>
                Join
              </button>
            </form>
          )}
          {errors.join && <p className="form-error" role="alert">{errors.join}</p>}
          <button className="home-action" type="button" onClick={openTerminal}>
            Open terminal
          </button>
        </section>
        <section className="home-recent">
          <h2>Recent</h2>
          {rows.length === 0 ? (
            <p className="mute">No projects yet</p>
          ) : (
            <ul aria-label="Recent">
              {rows.map(({ ws, where }) => (
                <li key={ws.id}>
                  <button type="button" className="home-project" onClick={() => openProject(ws.id)}>
                    <b>{ws.name}</b>
                    <span className="mute">{where}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <TerminalPanel />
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

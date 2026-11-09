/**
 * The signed-in session and which screen is up: Home or one project. It sits above
 * WorkspaceProvider, which is mounted per project, so switching projects starts clean.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { client } from '../client'
import type { Session } from '../client/types'
import { BootScreen } from '../shared/components/BootScreen'
import { LeaveDialog } from '../shared/components/LeaveDialog'
import { SignIn } from '../shared/components/SignIn'
import type { LoadState } from './status'
import { liveTabCount, terminal } from './terminal'

export type Screen = { kind: 'home' } | { kind: 'project'; id: string }

export type SessionApi = {
  session: Session
  screen: Screen
  /** Shown once on Home, e.g. after losing access to a project. */
  notice: string | null
  openProject(id: string): void
  goHome(notice?: string): void
  /** The open project is gone: no confirmation, back to Home with a notice. */
  lost(id: string): void
  /** You just left or deleted the open project: no confirmation, back to Home, no notice. */
  closeProject(): void
  refresh(): Promise<Session>
  clearNotice(): void
  /** Ends the session on this device: terminals close and the sign-in screen shows. Rejects
   * with the client's error and changes nothing when signing out fails. */
  signOut(): Promise<void>
}

export const SessionCtx = createContext<SessionApi | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<LoadState>({ status: 'loading' })
  const [session, setSession] = useState<Session | null>(null)
  const [screen, setScreen] = useState<Screen>({ kind: 'home' })
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState<{ count: number; go: () => void } | null>(null)
  /** Not null: the sign-in screen is up; expiredEmail is set when the session expired. */
  const [signedOut, setSignedOut] = useState<{ expiredEmail: string | null } | null>(null)
  const sessionRef = useRef<Session | null>(null)
  sessionRef.current = session

  const start = useCallback(() => {
    setBoot({ status: 'loading' })
    void (async () => {
      try {
        const s = await client.session()
        if (s) {
          setSession(s)
        } else {
          const why = await client.signedOutReason().catch(() => ({ reason: 'none' as const, email: null }))
          setSignedOut({ expiredEmail: why.reason === 'expired' ? why.email : null })
        }
        setBoot({ status: 'ready' })
      } catch (err) {
        setBoot({ status: 'error', message: err instanceof Error && err.message ? err.message : 'Could not sign in' })
      }
    })()
  }, [])

  useEffect(start, [start])

  // The session was rejected while in use: there is nothing left to confirm, so terminals
  // and the project close at once and the sign-in screen says why.
  useEffect(
    () =>
      client.onAuthExpired(() => {
        // One event per open project: only the first, while signed in, counts. A later one
        // must not wipe the expired line or what is typed on the sign-in screen.
        if (!sessionRef.current) return
        const email = sessionRef.current.user.email
        sessionRef.current = null
        void terminal.closeAll()
        void client.projects.close(terminal.getState().project).catch(() => {})
        setPending(null)
        terminal.setProject('')
        setScreen({ kind: 'home' })
        setNotice(null)
        setSession(null)
        setSignedOut((prev) => prev ?? { expiredEmail: email })
      }),
    [],
  )

  const refresh = useCallback(async () => {
    const s = await client.session()
    if (!s) throw new Error('Signed out')
    setSession(s)
    return s
  }, [])

  // Leaving the current screen ends its terminals: ask first when any still runs.
  const leave = useCallback((go: () => void) => {
    const run = () => {
      void terminal.closeAll()
      void client.projects.close(terminal.getState().project).catch(() => {})
      go()
    }
    const count = liveTabCount(terminal.getState())
    if (count === 0) run()
    else setPending({ count, go: run })
  }, [])

  const api = useMemo<SessionApi | null>(() => {
    if (!session) return null
    return {
      session,
      screen,
      notice,
      openProject: (id) => {
        if (screen.kind === 'project' && screen.id === id) return
        leave(() => {
          setNotice(null)
          terminal.setProject(id)
          setScreen({ kind: 'project', id })
        })
      },
      goHome: (text) =>
        leave(() => {
          setNotice(text ?? null)
          terminal.setProject('')
          setScreen({ kind: 'home' })
        }),
      lost: (id) => {
        const name = sessionRef.current?.workspaces.find((w) => w.id === id)?.name ?? 'that project'
        void terminal.closeAll()
        void client.projects.close(id).catch(() => {})
        setNotice(`You no longer have access to ${name}`)
        terminal.setProject('')
        setScreen({ kind: 'home' })
        void refresh().catch(() => {})
      },
      closeProject: () => {
        void terminal.closeAll()
        void client.projects.close(terminal.getState().project).catch(() => {})
        setNotice(null)
        terminal.setProject('')
        setScreen({ kind: 'home' })
      },
      refresh,
      clearNotice: () => setNotice(null),
      signOut: async () => {
        await client.signOut()
        void terminal.closeAll()
        void client.projects.close(terminal.getState().project).catch(() => {})
        terminal.setProject('')
        setScreen({ kind: 'home' })
        setNotice(null)
        setSession(null)
        setSignedOut({ expiredEmail: null })
      },
    }
  }, [session, screen, notice, leave, refresh])

  if (!api) {
    if (signedOut) {
      return (
        <SignIn
          key={signedOut.expiredEmail ?? ''}
          expiredEmail={signedOut.expiredEmail}
          onSignedIn={(s) => {
            setSignedOut(null)
            setSession(s)
            setBoot({ status: 'ready' })
          }}
        />
      )
    }
    return <BootScreen state={boot.status === 'error' ? boot : { status: 'loading' }} onRetry={start} loadingText="Signing in…" />
  }
  return (
    <SessionCtx.Provider value={api}>
      {children}
      {pending && (
        <LeaveDialog
          count={pending.count}
          onCancel={() => setPending(null)}
          onConfirm={() => {
            const go = pending.go
            setPending(null)
            go()
          }}
        />
      )}
    </SessionCtx.Provider>
  )
}

export function useSession(): SessionApi {
  const api = useContext(SessionCtx)
  if (!api) throw new Error('useSession outside SessionProvider')
  return api
}

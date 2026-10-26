/**
 * The sign-in screen: email and a one-time code, or GitHub / Google in the system browser
 * when the server offers them. Four steps (start, code, name, browser) and never a Back
 * button: every step has its own way out.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { client } from '../../client'
import { errorCode, type AuthMethod, type AuthProvider, type Session } from '../../client/types'
import { Button } from './Button'

const RESEND_SECONDS = 60

const PROVIDER_NAMES: Record<AuthProvider, string> = { github: 'GitHub', google: 'Google' }

/** Uppercases a typed or pasted code, keeps only 0-9 and A-Z, at most 8, as ABCD-EFGH. */
export function formatCode(raw: string): string {
  const chars = raw.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8)
  return chars.length > 4 ? `${chars.slice(0, 4)}-${chars.slice(4)}` : chars
}

type Step = 'start' | 'code' | 'name' | 'browser'

function messageOf(err: unknown, fallback: string): string {
  if (errorCode(err) === 'invalid_code') return 'That code is invalid or expired.'
  return err instanceof Error && err.message ? err.message : fallback
}

export function SignIn({
  expiredEmail,
  onSignedIn,
}: {
  /** Not null: the session expired; shows a line and fills in the email. */
  expiredEmail: string | null
  onSignedIn: (session: Session) => void
}) {
  const [methods, setMethods] = useState<AuthMethod[]>(['email'])
  const [step, setStep] = useState<Step>('start')
  const [email, setEmail] = useState(expiredEmail ?? '')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [provider, setProvider] = useState<AuthProvider>('github')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [resendIn, setResendIn] = useState(0)
  // Bumped on each send: restarts the Resend countdown.
  const [sendCount, setSendCount] = useState(0)
  // Bumped by Cancel and by each browser attempt, so a stale signIn result is ignored.
  const attemptRef = useRef(0)

  useEffect(() => {
    let live = true
    client
      .authMethods()
      .then((m) => {
        if (live) setMethods(m)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (sendCount === 0) return
    setResendIn(RESEND_SECONDS)
    const timer = setInterval(() => {
      setResendIn((n) => {
        if (n <= 1) clearInterval(timer)
        return Math.max(0, n - 1)
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [sendCount])

  const providers = methods.filter((m): m is AuthProvider => m === 'github' || m === 'google')

  async function sendCode() {
    setBusy(true)
    setError(null)
    try {
      await client.emailSend(email.trim())
      setCode('')
      setStep('code')
      setResendIn(RESEND_SECONDS)
      setSendCount((n) => n + 1)
    } catch (err) {
      setError(messageOf(err, 'Could not send the code'))
    } finally {
      setBusy(false)
    }
  }

  async function verify(withName?: string) {
    setBusy(true)
    setError(null)
    try {
      const session =
        withName === undefined
          ? await client.emailVerify(email.trim(), code)
          : await client.emailVerify(email.trim(), code, withName)
      onSignedIn(session)
    } catch (err) {
      if (errorCode(err) === 'name_required') {
        setStep('name')
      } else {
        // The code may have expired while the name was typed: back to the code step.
        if (withName !== undefined && errorCode(err) === 'invalid_code') setStep('code')
        setError(messageOf(err, 'Could not sign in'))
      }
    } finally {
      setBusy(false)
    }
  }

  async function browser(p: AuthProvider) {
    const attempt = ++attemptRef.current
    setProvider(p)
    setError(null)
    setStep('browser')
    try {
      const session = await client.signIn(p)
      if (attempt === attemptRef.current) onSignedIn(session)
    } catch (err) {
      if (attempt !== attemptRef.current || errorCode(err) === 'cancelled') return
      setStep('start')
      setError(messageOf(err, 'Could not sign in'))
    }
  }

  function cancelBrowser() {
    attemptRef.current += 1
    setStep('start')
    setError(null)
    void client.cancelSignIn().catch(() => {})
  }

  function submit(e: FormEvent, run: () => void) {
    e.preventDefault()
    if (!busy) run()
  }

  const errorLine = error && (
    <p className="form-error" role="alert">
      {error}
    </p>
  )

  return (
    <div className="boot-screen">
      <div className="sign-in">
        <span className="boot-logo" aria-hidden>
          t
        </span>

        {step === 'start' && (
          <form className="sign-in-form" onSubmit={(e) => submit(e, () => void sendCode())}>
            <h1>Sign in to teamup</h1>
            {expiredEmail && <p className="sign-in-note">Your session expired. Sign in again.</p>}
            {providers.map((p) => (
              <Button key={p} onClick={() => void browser(p)} disabled={busy}>
                Continue with {PROVIDER_NAMES[p]}
              </Button>
            ))}
            {providers.length > 0 && <span className="sign-in-or">or</span>}
            <input
              type="email"
              aria-label="Email"
              placeholder="you@example.com"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button type="submit" disabled={busy || email.trim() === ''}>
              Continue with email
            </Button>
            {errorLine}
          </form>
        )}

        {step === 'code' && (
          <form className="sign-in-form" onSubmit={(e) => submit(e, () => void verify())}>
            <h1>Check your email</h1>
            <p className="sign-in-note">We sent a code to {email.trim()}. It expires in 5 minutes.</p>
            <input
              className="sign-in-code"
              aria-label="Code"
              placeholder="ABCD-EFGH"
              autoFocus
              autoComplete="one-time-code"
              spellCheck={false}
              value={code}
              onChange={(e) => setCode(formatCode(e.target.value))}
            />
            <Button type="submit" disabled={busy || code.length < 9}>
              Sign in
            </Button>
            {errorLine}
            <Button
              onClick={() => {
                setError(null)
                setStep('start')
              }}
              disabled={busy}
            >
              Use a different email
            </Button>
            <Button onClick={() => void sendCode()} disabled={busy || resendIn > 0}>
              {resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}
            </Button>
          </form>
        )}

        {step === 'name' && (
          <form className="sign-in-form" onSubmit={(e) => submit(e, () => void verify(name.trim()))}>
            <h1>What&apos;s your name?</h1>
            <p className="sign-in-note">Your teammates see it in tasks, chats and mentions.</p>
            <input
              aria-label="Name"
              autoFocus
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button type="submit" disabled={busy || name.trim() === ''}>
              Continue
            </Button>
            {errorLine}
          </form>
        )}

        {step === 'browser' && (
          <div className="sign-in-form">
            <h1>Continue in your browser</h1>
            <p className="sign-in-note">Finish signing in with {PROVIDER_NAMES[provider]}, then come back here.</p>
            <Button onClick={cancelBrowser}>Cancel</Button>
          </div>
        )}
      </div>
    </div>
  )
}

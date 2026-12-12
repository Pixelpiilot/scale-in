import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

/* Turns raw Supabase errors into friendly, readable messages. */
function friendly(message) {
  const m = (message || '').toLowerCase()
  if (m.includes('invalid login credentials')) return 'Incorrect email or password. Please try again.'
  if (m.includes('email not confirmed'))
    return 'Your email is not confirmed yet. Open the confirmation link in your inbox, then sign in.'
  if (m.includes('user already registered') || m.includes('already been registered'))
    return 'This email is already registered. Use the "Sign in" tab instead.'
  if (m.includes('at least 6 characters')) return 'Password must be at least 6 characters long.'
  if (m.includes('invalid format') || m.includes('unable to validate email'))
    return "That email doesn't look valid. Please check it and try again."
  if (m.includes('rate limit') || m.includes('too many'))
    return 'Too many attempts. Please wait a moment and try again.'
  if (m.includes('signups not allowed') || m.includes('signup is disabled'))
    return 'Sign ups are currently disabled. Please try again later.'
  return 'Something went wrong. Please try again.'
}

const fieldCls =
  'h-10 w-full rounded-lg border border-line bg-black/50 px-3 text-[14px] text-neutral-100 outline-none transition placeholder:text-neutral-500 focus:border-signal/45 focus:bg-black/70 focus:ring-2 focus:ring-signal/15'

function Field({ label, children, hint }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.14em] text-neutral-300">
        {label}
        {hint}
      </span>
      {children}
    </label>
  )
}

export default function AuthModal({ open, initialMode = 'signin', onClose }) {
  const [mode, setMode] = useState(initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const emailRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setMode(initialMode)
    setError('')
    setNotice('')
    setPassword('')
    const t = setTimeout(() => emailRef.current?.focus(), 60)
    return () => clearTimeout(t)
  }, [open, initialMode])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open, busy, onClose])

  if (!open) return null

  const isSignUp = mode === 'signup'

  const switchMode = (next) => {
    setMode(next)
    setError('')
    setNotice('')
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setNotice('')

    const cleanEmail = email.trim()
    if (!cleanEmail) return setError('Please enter your email.')
    if (!password) return setError('Please enter your password.')
    if (isSignUp && password.length < 6) return setError('Password must be at least 6 characters long.')

    setBusy(true)
    try {
      if (isSignUp) {
        const { data, error: err } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
        })
        if (err) throw err
        // session mil gaya => email confirmation off hai, seedha andar.
        if (!data.session) {
          setNotice(
            `Confirmation email sent to ${cleanEmail}. Open the link in your inbox (or spam), then sign in.`,
          )
          setPassword('')
        }
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        })
        if (err) throw err
        // onAuthStateChange App me session set kar dega — modal khud band ho jayega.
      }
    } catch (err) {
      setError(friendly(err?.message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/75 backdrop-blur-sm"
        onClick={() => !busy && onClose()}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={isSignUp ? 'Create account' : 'Sign in'}
        className="anim-up relative w-full max-w-100 overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl shadow-black/70"
      >
        <div className="pointer-events-none absolute inset-x-0 -top-24 h-40 bg-[radial-gradient(50%_100%_at_50%_100%,rgba(5,223,114,0.14),transparent_70%)]" />

        <div className="relative px-6 pb-6 pt-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="grid h-7 w-7 place-items-center rounded-md bg-signal/10 ring-1 ring-signal/30">
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="#05df72" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 18l5-5 3.5 3.5L20 7" />
                    <path d="M15 7h5v5" />
                  </svg>
                </span>
                <span className="text-[14px] font-semibold text-white">ScaleIn</span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-signal/70">
                  Terminal
                </span>
              </div>
              <h2 className="mt-3 text-[19px] font-semibold tracking-tight text-white">
                {isSignUp ? 'Create your account' : 'Welcome back'}
              </h2>
              <p className="mt-1 text-[13px] text-neutral-400">
                {isSignUp
                  ? 'Terminal access unlocks right after you sign up.'
                  : 'Sign in to open the terminal.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => !busy && onClose()}
              aria-label="Close"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-neutral-400 transition hover:bg-white/6 hover:text-white"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          {/* mode switch */}
          <div className="mt-5 flex rounded-lg border border-line bg-black/40 p-1">
            {[
              ['signin', 'Sign in'],
              ['signup', 'Sign up'],
            ].map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => switchMode(val)}
                className={`flex-1 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition ${
                  mode === val ? 'bg-signal/15 text-signal shadow-[inset_0_0_0_1px_rgba(5,223,114,0.3)]' : 'text-neutral-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="mt-5 space-y-4">
            <Field label="Email">
              <input
                ref={emailRef}
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@email.com"
                className={fieldCls}
              />
            </Field>

            <Field
              label="Password"
              hint={isSignUp ? <span className="normal-case tracking-normal text-neutral-500">min 6 chars</span> : null}
            >
              <div className="relative">
                <input
                  type={showPw ? 'text' : 'password'}
                  autoComplete={isSignUp ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`${fieldCls} pr-11`}
                />
                <button
                  type="button"
                  onClick={() => setShowPw((s) => !s)}
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-neutral-400 transition hover:text-signal"
                >
                  {showPw ? (
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 3l18 18M10.6 10.7a2 2 0 0 0 2.7 2.7" />
                      <path d="M9.9 5.2A9.7 9.7 0 0 1 12 5c5 0 9 4.5 9 7 0 .9-.6 2.1-1.6 3.2M6.3 6.9C3.9 8.4 3 10.4 3 12c0 2.5 4 7 9 7 1 0 1.9-.2 2.8-.5" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 12s3.6-7 9-7 9 7 9 7-3.6 7-9 7-9-7-9-7z" />
                      <circle cx="12" cy="12" r="2.6" />
                    </svg>
                  )}
                </button>
              </div>
            </Field>

            {error && (
              <p className="rounded-lg border border-loss/30 bg-loss/8 px-3 py-2.5 text-[12.5px] leading-relaxed text-[#ff9ba2]">
                {error}
              </p>
            )}

            {notice && (
              <p className="rounded-lg border border-signal/30 bg-signal/[0.07] px-3 py-2.5 text-[12.5px] leading-relaxed text-signal">
                {notice}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-signal text-[14px] font-semibold text-[#04120b] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy && (
                <svg viewBox="0 0 24 24" className="h-4 w-4 animate-spin" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                  <path d="M12 3a9 9 0 1 0 9 9" />
                </svg>
              )}
              {busy ? 'Please wait…' : isSignUp ? 'Create account' : 'Sign in'}
            </button>
          </form>

          <p className="mt-4 text-center text-[12px] text-neutral-400">
            {isSignUp ? 'Already have an account?' : 'New here?'}{' '}
            <button
              type="button"
              onClick={() => switchMode(isSignUp ? 'signin' : 'signup')}
              className="font-medium text-signal transition hover:underline"
            >
              {isSignUp ? 'Sign in' : 'Sign up'}
            </button>
          </p>
        </div>
      </div>
    </div>
  )
}

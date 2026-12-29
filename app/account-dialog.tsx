'use client'
import { useState, useEffect, type FormEvent, type ReactNode } from 'react'
import {
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LogOut,
  Mail,
  MailCheck,
  Pencil,
  UserRound,
  ArrowLeft,
} from 'lucide-react'
import type { Store } from '@/lib/library'
import type { Piece } from '@/lib/catalog'
import { avatarIds, avatarNames, type AvatarId } from '@/lib/avatars'
import { Avatar } from './avatar'

type Screen =
  'login' | 'signup' | 'verify' | 'reset' | 'sent' | 'profile' | 'name' | 'password' | 'email' | 'avatar'
type ProfileChange = { name: string } | { avatar: AvatarId }
const titles: Record<Screen, string> = {
  login: 'Sign in',
  signup: 'Create your account',
  verify: 'Verify your email',
  reset: 'Reset your password',
  sent: 'Check your inbox',
  profile: 'Your account',
  avatar: 'Choose your avatar',
  name: 'Edit display name',
  password: 'Change password',
  email: 'Change email',
}
type Sdk = typeof import('@/lib/firebase-browser')

function explanation(error: unknown) {
  const code = (error as { code?: string }).code
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return ''
  if (code === 'auth/popup-blocked') return 'Allow pop-ups for this site and try again.'
  if (code === 'auth/unauthorized-domain' || code === 'auth/unauthorized-continue-uri')
    return 'This site is not authorized for sign-in. Open MaiPiano on its configured domain.'
  if (code === 'auth/operation-not-allowed') return 'This sign-in method is unavailable. Try another method.'
  if (code === 'auth/too-many-requests') return 'Too many attempts. Wait a few minutes and try again.'
  if (code === 'auth/invalid-email') return 'Enter a valid email address.'
  if (code === 'auth/email-already-in-use' || code === 'auth/account-exists-with-different-credential')
    return 'Try signing in with your existing account or reset your password.'
  if (code === 'auth/password-does-not-meet-requirements' || code === 'auth/weak-password')
    return 'Choose a longer password with a mix of letters, numbers and symbols.'
  if (code === 'auth/network-request-failed') return 'Check your internet connection and try again.'
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-login-credentials'
  )
    return 'The email or password is incorrect. Try again or reset your password.'
  if (error instanceof Error && error.message === 'expired') return 'Please return to sign-in and try again.'
  if (error instanceof Error && error.message === 'session')
    return 'Your library is temporarily unavailable. Try signing in again shortly.'
  return 'We couldn’t complete that request. Please try again.'
}

function Password({
  label = 'Password',
  name = 'password',
  fresh = false,
  mismatch = false,
}: {
  label?: string
  name?: string
  fresh?: boolean
  mismatch?: boolean
}) {
  const [visible, show] = useState(false)
  const confirming = name === 'confirmPassword'
  return (
    <div className="auth-field">
      <label htmlFor={name}>{label}</label>
      <div className="auth-input">
        <input
          id={name}
          name={name}
          type={visible ? 'text' : 'password'}
          required
          minLength={fresh && !confirming ? 8 : 1}
          autoComplete={fresh ? 'new-password' : 'current-password'}
          placeholder={
            confirming ? 'Re-enter your password' : fresh ? 'At least 8 characters' : 'Enter your password'
          }
          aria-invalid={mismatch || undefined}
          aria-describedby={mismatch ? 'password-mismatch' : undefined}
        />
        <button
          className="icon"
          type="button"
          aria-label={
            (visible ? 'Hide ' : 'Show ') + (confirming ? 'password confirmation' : label.toLowerCase())
          }
          aria-pressed={visible}
          onClick={() => show(!visible)}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {mismatch && (
        <small id="password-mismatch" role="alert">
          Passwords don’t match. Please try again.
        </small>
      )}
    </div>
  )
}
function GoogleMark() {
  return (
    <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24">
      <path
        fill="#4285f4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.09-1.93 3.27-4.77 3.27-8.1Z"
      />
      <path
        fill="#34a853"
        d="M12 23c2.98 0 5.48-.99 7.3-2.65l-3.58-2.77a6.6 6.6 0 0 1-9.85-3.47H2.18v2.85A11 11 0 0 0 12 23Z"
      />
      <path fill="#fbbc05" d="M5.87 14.11a6.6 6.6 0 0 1 0-4.22V7.04H2.18a11 11 0 0 0 0 9.92Z" />
      <path
        fill="#ea4335"
        d="M12 5.38c1.62 0 3.06.55 4.2 1.64l3.15-3.15A10.56 10.56 0 0 0 12 1a11 11 0 0 0-9.82 6.04l3.69 2.85A6.57 6.57 0 0 1 12 5.38Z"
      />
    </svg>
  )
}

export function AccountDialog({
  store,
  piece,
  transcribe,
  appearance,
  onProfile,
}: {
  store: Store
  piece?: Piece
  appearance: ReactNode
  transcribe?: boolean
  onProfile: (change: ProfileChange) => void
}) {
  const { firebase: config, user } = store
  const [sdk, setSdk] = useState<Sdk>()
  const [screen, setScreen] = useState<Screen>(user ? 'profile' : 'login')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [sent, setSent] = useState(false)
  const [mismatch, setMismatch] = useState(false)

  useEffect(() => {
    if (!config) return
    let active = true
    import('@/lib/firebase-browser')
      .then((mod) => {
        if (active) {
          mod.prepare(config)
          setSdk(mod)
        }
      })
      .catch(() => setError('Sign-in could not load. Refresh the page to try again.'))
    return () => {
      active = false
    }
  }, [config])
  useEffect(
    () => () => {
      void sdk?.clear()
    },
    [sdk],
  )
  useEffect(() => {
    if (!cooldown) return
    const timer = setTimeout(() => setCooldown((t) => t - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])
  function go(next: Screen) {
    setScreen(next)
    setMismatch(false)
    setError('')
    setNotice('')
    if (screen === 'verify') void sdk?.clear()
  }
  async function run(action: () => Promise<void>) {
    if (busy) return
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await action()
    } catch (e) {
      setError(explanation(e))
    } finally {
      setBusy(false)
    }
  }
  function enter() {
    location.replace(
      transcribe
        ? '/library?upload=1'
        : piece
          ? '/scores/' + encodeURIComponent(piece.id)
          : location.pathname === '/pricing'
            ? '/pricing'
            : '/library?signed_in=1',
    )
  }
  async function send() {
    await sdk!.sendVerification(transcribe ? 'upload' : piece?.id)
    setSent(true)
    setCooldown(45)
  }
  async function authenticate(method: 'google' | 'login' | 'signup', password = '') {
    const result = await sdk!.authenticate(config!, method, email.trim(), password)
    if (!result.emailVerified) {
      setEmail(result.email || email)
      go('verify')
      setSent(false)
      if (method === 'signup' || method === 'google') await send()
      return
    }
    await sdk!.finish(result)
    enter()
  }
  async function logout(passwordChanged = false) {
    const response = await fetch('/auth/logout' + (passwordChanged ? '?all=1' : ''), { method: 'POST' })
    if (!response.ok) throw new Error()
    location.replace(passwordChanged ? '/?login=1&changed=1' : '/library?signed_out=1')
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const value = (key: string) => String(data.get(key) ?? '')
    const password = value('password')
    if (screen === 'signup' && password !== value('confirmPassword')) {
      setError('')
      setMismatch(true)
      event.currentTarget.querySelector<HTMLInputElement>('#confirmPassword')?.focus()
      return
    }
    void run(async () => {
      if (screen === 'login' || screen === 'signup') return authenticate(screen, password)
      if (screen === 'reset') {
        await sdk!.reset(config!, email.trim(), transcribe ? 'upload' : piece?.id)
        go('sent')
        return
      }
      if ((screen === 'name' || screen === 'avatar') && user) {
        const name = value('name').trim()
        const avatar = avatarIds.find((id) => id === value('avatar'))
        if (screen === 'name' && !name) {
          setError('Enter a display name.')
          return
        }
        if (screen === 'avatar' && !avatar) return setError('Choose an avatar.')
        const change = avatar ? { avatar } : { name }
        const res = await fetch('/auth/profile', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...change, owner: user.id }),
        })
        if (!res.ok) throw new Error()
        onProfile(change)
        go('profile')
        setNotice(avatar ? 'Avatar updated.' : 'Display name updated.')
        return
      }
      if (user && (screen === 'password' || screen === 'email')) {
        const next = screen === 'password' ? value('nextPassword') : value('newEmail').trim()
        if (screen === 'password' && password === next) {
          setError('Choose a different password.')
          return
        }
        await sdk!.changeCredential(config!, user.email, password, screen, next)
        if (screen === 'password') return logout(true)
        go('profile')
        setNotice('Check ' + next + ' to confirm the change. Then sign in again.')
      }
    })
  }
  const signIn = screen === 'login' || screen === 'signup'
  const login = screen === 'login'
  const back = () => go(user ? 'profile' : 'login')
  const action = (icon: ReactNode, text: string, fn: () => void) => (
    <button type="button" className="auth-row" onClick={fn}>
      {icon}
      {text}
      <ChevronRight size={16} />
    </button>
  )
  const heading = screen === 'verify' || screen === 'sent'
  const wrongOrigin =
    config?.signInOrigin && typeof window !== 'undefined' && location.origin !== config.signInOrigin
  const submitButton = (text: string) => (
    <button className="btn primary full" type="submit" disabled={busy || !sdk}>
      {busy ? <LoaderCircle className="spin" size={18} /> : text}
    </button>
  )
  return (
    <div className="auth-panel">
      <div className="auth-brand">
        <img src="/icon.svg" width={28} height={28} alt="" />
        maipiano
      </div>
      {heading && (
        <div className="auth-envelope">
          <MailCheck size={27} />
        </div>
      )}
      <h2 id="dialog-heading">{transcribe && login ? 'Sign in to transcribe' : titles[screen]}</h2>
      {piece && signIn && (
        <p className="auth-intro">
          {piece.freePdf
            ? `Buy the MusicXML and MP3 files for ${piece.title}. The PDF is free.`
            : `Buy ${piece.title}.`}
        </p>
      )}
      {!store.authEnabled || !config ? (
        <p className="auth-intro">Sign-in is temporarily unavailable. Please try again later.</p>
      ) : wrongOrigin ? (
        <a
          className="btn primary full"
          href={
            config.signInOrigin +
            '/?login=1' +
            (transcribe ? '&upload=1' : piece ? '&resume=' + encodeURIComponent(piece.id) : '')
          }
        >
          Open sign-in on {new URL(config.signInOrigin!).hostname}
        </a>
      ) : (
        <fieldset disabled={busy} aria-busy={busy}>
          {signIn && (
            <>
              {!piece && (
                <p className="auth-intro">
                  {transcribe
                    ? 'Sign in to upload audio and save the finished score in your private library.'
                    : login
                      ? 'Sign in to access your library and purchases.'
                      : 'Save your scores and favorites across devices.'}
                </p>
              )}
              <button
                className="btn secondary full"
                disabled={!sdk}
                type="button"
                onClick={() => run(() => authenticate('google'))}
              >
                <GoogleMark />
                Continue with Google
              </button>
              <div className="auth-divider">or</div>
            </>
          )}
          {screen === 'reset' && (
            <p className="auth-intro">Enter your account email to get a password reset link.</p>
          )}
          {(signIn || screen === 'reset') && (
            <form onSubmit={submit} key={screen} onInput={() => mismatch && setMismatch(false)}>
              <div className="auth-field">
                <label htmlFor="email">Email address</label>
                <input
                  id="email"
                  autoComplete="username"
                  type="email"
                  name="email"
                  placeholder="you@example.com"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              {signIn && (
                <div className="auth-pass">
                  <Password fresh={!login} />
                  {login && (
                    <button type="button" className="auth-link forgot" onClick={() => go('reset')}>
                      Forgot password?
                    </button>
                  )}
                </div>
              )}
              {screen === 'signup' && (
                <Password label="Confirm password" name="confirmPassword" fresh mismatch={mismatch} />
              )}
              {submitButton(login ? 'Sign in' : screen === 'signup' ? 'Create account' : 'Send reset link')}
            </form>
          )}
          {screen === 'verify' && (
            <>
              <p className="auth-intro">
                {sent ? 'We sent a verification link to ' : 'Please verify '}
                <strong>{email}</strong>
                {sent ? '. Open the link, then return here.' : ' before opening your library.'} If you don’t
                see the email, it might be in your spam folder.
              </p>
              <button
                className="btn primary full"
                onClick={() =>
                  run(async () => {
                    if (await sdk!.checkVerification()) enter()
                    else
                      setError(
                        'Your email is still unverified. Open the latest verification link and try again.',
                      )
                  })
                }
              >
                I’ve verified my email
              </button>
              <button className="auth-link resend" disabled={cooldown > 0} onClick={() => run(send)}>
                {cooldown
                  ? 'Resend in ' + cooldown + 's'
                  : sent
                    ? 'Resend verification email'
                    : 'Send verification email'}
              </button>
            </>
          )}
          {screen === 'sent' && (
            <p className="auth-intro">
              If an account exists for <strong>{email}</strong>, you’ll receive a password reset link. Check
              your spam folder too.
            </p>
          )}
          {screen === 'profile' && user && (
            <>
              <div className="auth-person">
                <button
                  className="auth-avatar"
                  type="button"
                  onClick={() => go('avatar')}
                  aria-label="Change avatar"
                  title="Change avatar"
                >
                  <Avatar id={user.avatar} />
                  <span>
                    <Pencil size={12} />
                  </span>
                </button>
                <div>
                  <strong>{user.name || user.email}</strong>
                  {user.name && <small>{user.email}</small>}
                  <small>
                    <Check size={14} /> Verified ·{' '}
                    {user.google && user.password
                      ? 'Google and password'
                      : user.google
                        ? 'Google'
                        : 'Email and password'}
                  </small>
                </div>
              </div>
              {appearance}
              {store.plans && (
                <a className="inline-link" href="/pricing">
                  Plans and billing
                </a>
              )}
              <div className="auth-list">
                {action(<UserRound />, 'Edit display name', () => go('name'))}
                {user.password && action(<KeyRound />, 'Change password', () => go('password'))}
                {user.password && !user.google && action(<Mail />, 'Change email', () => go('email'))}
              </div>
              <button className="btn secondary full" onClick={() => run(() => logout())}>
                <LogOut size={17} />
                Sign out
              </button>
            </>
          )}
          {screen === 'avatar' && user && (
            <form onSubmit={submit}>
              <fieldset className="avatar-grid" aria-label="Cat Orchestra avatars">
                {avatarIds.map((id) => (
                  <label key={id} title={avatarNames[id]}>
                    <input
                      type="radio"
                      name="avatar"
                      value={id}
                      aria-label={avatarNames[id]}
                      defaultChecked={user.avatar === id}
                      required
                    />
                    <Avatar id={id} />
                    <span className="avatar-check">
                      <Check size={15} />
                    </span>
                  </label>
                ))}
              </fieldset>
              {submitButton('Save avatar')}
            </form>
          )}
          {screen === 'name' && user && (
            <form onSubmit={submit}>
              <div className="auth-field">
                <label htmlFor="name">Display name</label>
                <input
                  name="name"
                  id="name"
                  autoComplete="nickname"
                  required
                  maxLength={60}
                  defaultValue={user.name}
                />
              </div>
              {submitButton('Save changes')}
            </form>
          )}
          {(screen === 'password' || screen === 'email') && user && (
            <form onSubmit={submit}>
              <p>
                {screen === 'password'
                  ? 'Changing your password signs you out on every device.'
                  : 'We’ll send a confirmation link to your new email.'}
              </p>
              <input autoComplete="username" readOnly hidden value={user.email} />
              <Password label="Current password" />
              {screen === 'password' ? (
                <Password label="New password" name="nextPassword" fresh />
              ) : (
                <div className="auth-field">
                  <label htmlFor="newEmail">New email address</label>
                  <input id="newEmail" name="newEmail" autoComplete="email" type="email" required />
                </div>
              )}
              {submitButton(screen === 'password' ? 'Update password' : 'Send confirmation')}
            </form>
          )}
          {error && (
            <p className="auth-warning" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="auth-notice" role="status">
              {notice}
            </p>
          )}
          {signIn ? (
            <p className="auth-switch">
              {login ? 'New to MaiPiano?' : 'Already have an account?'}{' '}
              <button className="auth-link" onClick={() => go(login ? 'signup' : 'login')}>
                {login ? 'Create account' : 'Sign in'}
              </button>
            </p>
          ) : (
            screen !== 'profile' && (
              <button className="auth-link auth-back" onClick={back}>
                <ArrowLeft size={15} />
                {user ? 'Back to account' : 'Back to sign in'}
              </button>
            )
          )}
        </fieldset>
      )}
    </div>
  )
}

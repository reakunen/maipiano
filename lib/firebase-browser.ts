import { initializeApp } from 'firebase/app'
import {
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  connectAuthEmulator,
  inMemoryPersistence,
  initializeAuth,
  signInWithPopup,
  signOut,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updatePassword,
  verifyBeforeUpdateEmail,
  type Auth,
  type User,
} from 'firebase/auth'
import type { WebConfig } from './firebase-config'

let auth: Auth | undefined
export function prepare({ emulator, projectId, apiKey, appId, authDomain }: WebConfig) {
  if (!auth) {
    auth = initializeAuth(initializeApp({ projectId, apiKey, appId, authDomain }), {
      persistence: inMemoryPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    })
    if (emulator) connectAuthEmulator(auth, 'http://' + emulator, { disableWarnings: true })
  }
  return auth
}

export async function clear() {
  if (auth?.currentUser) await signOut(auth)
}

function continueSettings(piece?: string) {
  const url = new URL('/', location.origin)
  url.searchParams.set('login', '1')
  if (piece) url.searchParams.set('resume', piece)
  return { url: url.href }
}

export async function authenticate(
  config: WebConfig,
  method: 'signup' | 'login' | 'google',
  email: string,
  password: string,
) {
  const client = prepare(config)
  const { user } =
    method === 'google'
      ? await signInWithPopup(client, new GoogleAuthProvider())
      : method === 'signup'
        ? await createUserWithEmailAndPassword(client, email, password)
        : await signInWithEmailAndPassword(client, email, password)
  return user
}

export async function finish(user: User) {
  const idToken = await user.getIdToken(true)
  const response = await fetch('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken, refreshToken: user.refreshToken }),
  })
  if (!response.ok) throw new Error(response.status === 401 ? 'expired' : 'session')
  await clear()
}

export async function sendVerification(piece?: string) {
  const user = auth?.currentUser
  if (!user) throw new Error('expired')
  await sendEmailVerification(user, continueSettings(piece))
}

export async function checkVerification() {
  const user = auth?.currentUser
  if (!user) throw new Error('expired')
  await user.reload()
  if (!user.emailVerified) return false
  await finish(user)
  return true
}

export async function reset(config: WebConfig, email: string, piece?: string) {
  try {
    await sendPasswordResetEmail(prepare(config), email, continueSettings(piece))
  } catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error
  }
}

export async function changeCredential(
  config: WebConfig,
  email: string,
  password: string,
  action: 'password' | 'email',
  value: string,
) {
  const user = await authenticate(config, 'login', email, password)
  try {
    if (!user.emailVerified) throw new Error('expired')
    if (action === 'password') await updatePassword(user, value)
    else await verifyBeforeUpdateEmail(user, value, continueSettings())
  } finally {
    await clear()
  }
}

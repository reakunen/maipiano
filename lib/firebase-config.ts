// Only send the public Firebase Web app settings. Admin credentials stay outside the app.
export function firebaseConfig() {
  const {
    FIREBASE_PROJECT_ID: projectId,
    FIREBASE_WEB_API_KEY: apiKey,
    FIREBASE_APP_ID: appId,
    FIREBASE_AUTH_EMULATOR_HOST: emulator,
  } = process.env
  if (!projectId || !apiKey || !appId) return null
  if (
    emulator &&
    !(
      emulator === '127.0.0.1:9099' &&
      projectId === 'demo-maipiano' &&
      process.env.STORE_ORIGIN?.startsWith('http://127.0.0.1:') &&
      process.env.AWS_ENDPOINT_URL_S3?.startsWith('http://127.0.0.1:')
    )
  )
    return null
  return {
    projectId,
    apiKey,
    appId,
    authDomain: projectId + '.firebaseapp.com',
    emulator,
    signInOrigin: process.env.STORE_ORIGIN?.replace(/\/$/, ''),
  }
}
export type WebConfig = NonNullable<ReturnType<typeof firebaseConfig>>

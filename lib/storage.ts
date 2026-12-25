import { siteOrigin } from './site-origin'
import {
  S3Client,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { awsCredentialsProvider } from '@vercel/oidc-aws-credentials-provider'

export const storageReady = () => !!(process.env.S3_BUCKET && process.env.AWS_REGION)
// A local next start also runs with NODE_ENV=production. Only loopback sites
// may use the developer profile. Deployments use the server's IAM role.
export function localAwsProfile(origin: string | undefined, profile: string | undefined) {
  return origin && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/?$/.test(origin)
    ? profile || undefined
    : undefined
}
export function awsClientOptions() {
  const roleArn = process.env.MAIPIANO_AWS_ROLE_ARN?.trim()
  if (process.env.VERCEL_ENV === 'production' && roleArn) {
    const region = 'us-west-2'
    return {
      region,
      credentials: awsCredentialsProvider({
        roleArn,
        roleSessionName: 'maipiano-web',
        clientConfig: { region },
      }),
    }
  }
  return {
    region: process.env.AWS_REGION,
    profile: localAwsProfile(siteOrigin() ?? undefined, process.env.MAIPIANO_AWS_PROFILE),
  }
}
let instance: S3Client | undefined
function client() {
  if (!storageReady()) throw new Error('Missing S3 configuration')
  return (instance ??= new S3Client({
    ...awsClientOptions(),
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    forcePathStyle: !!process.env.AWS_ENDPOINT_URL_S3,
  }))
}
// Coalesce readiness checks per warm instance. Never list or read customer objects.
let probe: { until: number; result: Promise<boolean> } | undefined
export function storageReachable() {
  if (!storageReady()) return false
  if (!probe || probe.until <= Date.now()) {
    const result = client()
      .send(new HeadBucketCommand({ Bucket: process.env.S3_BUCKET }), {
        abortSignal: AbortSignal.timeout(5000),
      })
      .then(
        () => true,
        () => false,
      )
    probe = { until: Date.now() + 30000, result }
  }
  return probe.result
}

function object(key: string) {
  if (!/^[a-zA-Z0-9_.\/-]+$/.test(key) || key.includes('..') || key.startsWith('/'))
    throw new Error('Invalid key')
  return { Bucket: process.env.S3_BUCKET!, Key: 'app/' + key }
}
export function namespace(user: string) {
  if (!/^[a-f0-9]{64}$/.test(user)) throw new Error('Invalid account')
  return 'users/' + user
}
// One-time bootstrap for the catalog tally. Only visit account index keys.
export async function* accountIds() {
  let token: string | undefined
  do {
    const result = await client().send(
      new ListObjectsV2Command({
        Bucket: process.env.S3_BUCKET!,
        Prefix: 'app/users/',
        Delimiter: '/',
        ContinuationToken: token,
      }),
    )
    for (const { Prefix } of result.CommonPrefixes ?? []) {
      const id = Prefix?.match(/^app\/users\/([a-f0-9]{64})\/$/)?.[1]
      if (id) yield id
    }
    token = result.NextContinuationToken
  } while (token)
}
function status(error: unknown) {
  return (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode
}
export async function readJson<T>(key: string): Promise<{ value: T; tag: string } | undefined> {
  try {
    const response = await client().send(new GetObjectCommand(object(key)))
    if (!response.Body || !response.ETag) throw new Error('Incomplete object')
    return {
      value: JSON.parse(await response.Body.transformToString()),
      tag: response.ETag,
    }
  } catch (error) {
    if (status(error) === 404 && (error as Error).name === 'NoSuchKey') return
    throw error
  }
}
export async function writeJson(key: string, data: unknown, tag?: string) {
  return client().send(
    new PutObjectCommand({
      ...object(key),
      Body: JSON.stringify(data),
      ContentType: 'application/json',
      CacheControl: 'private, no-store',
      ...(tag ? { IfMatch: tag } : { IfNoneMatch: '*' }),
    }),
  )
}

export const exportTypes = {
  pdf: 'application/pdf',
  musicxml: 'application/vnd.recordare.musicxml+xml',
  mp3: 'audio/mpeg',
} as const

export type Revision = { id: string; revision: string }

function exportKey(owner: string, { id, revision }: Revision, format: keyof typeof exportTypes) {
  if (![id, revision].every((part) => /^[a-f0-9-]{36}$/i.test(part))) throw new Error('Invalid revision')
  return namespace(owner) + '/exports/' + id + '/' + revision + '/score.' + format
}

export function exportKeys(owner: string, version: Revision) {
  return (Object.keys(exportTypes) as (keyof typeof exportTypes)[]).map((format) =>
    exportKey(owner, version, format),
  )
}

export async function writeExports(
  owner: string,
  version: Revision,
  files: Record<keyof typeof exportTypes, Buffer>,
) {
  // All PUTs must settle before rollback, including the slowest upload.
  const writes = await Promise.allSettled(
    (Object.keys(exportTypes) as (keyof typeof exportTypes)[]).map((format) =>
      client().send(
        new PutObjectCommand({
          ...object(exportKey(owner, version, format)),
          Body: files[format],
          ContentType: exportTypes[format],
          Metadata: { generatedBy: owner, scoreId: version.id, revision: version.revision },
          CacheControl: 'private, no-store',
          IfNoneMatch: '*',
        }),
      ),
    ),
  )
  const failure = writes.find((write) => write.status === 'rejected')
  if (failure) throw failure.reason
}
// Each update reads the current version and only writes if that version still exists.
// Keep callbacks free of side effects, since a concurrent writer can force a retry.
export async function updateJson<T, R>(key: string, empty: () => T, apply: (value: T) => R): Promise<R> {
  for (let i = 0; i < 7; i++) {
    const snapshot = await readJson<T>(key)
    const value = snapshot?.value ?? empty()
    const before = snapshot && JSON.stringify(value)
    const result = apply(value)
    if (snapshot && before === JSON.stringify(value)) return result
    try {
      await writeJson(key, value, snapshot?.tag)
      return result
    } catch (error) {
      if (![409, 412].includes(status(error) ?? 0)) throw error
      await new Promise((resolve) => setTimeout(resolve, 10 * 2 ** i + Math.random() * 25))
    }
  }
  throw new Error('Concurrent changes, retry')
}
export async function removeObject(key: string) {
  return client().send(new DeleteObjectCommand(object(key)))
}

const types = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4' }
export type AudioExt = keyof typeof types
const mediaTypes = { ...types, pcm: 'audio/pcm' }
export const audioLimit = 30 * 1024 * 1024
export async function existingAudio(key: string, ext: keyof typeof mediaTypes) {
  try {
    const result = await client().send(new HeadObjectCommand(object(key)))
    if (!result.ContentLength || result.ContentLength > audioLimit || result.ContentType !== mediaTypes[ext])
      throw new Error('Invalid recording')
    return result.ContentLength
  } catch (error) {
    if (status(error) === 404) return 0
    throw error
  }
}
export async function signAudio(key: string, ext: keyof typeof mediaTypes, size: number) {
  if (!Number.isInteger(size) || size < 1 || size > audioLimit) throw new Error('Invalid size')
  const command = new PutObjectCommand({
    ...object(key),
    ContentLength: size,
    ContentType: mediaTypes[ext],
    IfNoneMatch: '*',
  })
  const url = await getSignedUrl(client(), command, {
    expiresIn: 300,
    signableHeaders: new Set(['content-type', 'content-length', 'if-none-match']),
  })
  const headers = new URL(url).searchParams.get('X-Amz-SignedHeaders')?.split(';')
  if (!['content-type', 'content-length', 'if-none-match'].every((h) => headers?.includes(h)))
    throw new Error('Missing upload constraints')
  return url
}
export async function downloadAudio(key: string, ext: AudioExt) {
  return getSignedUrl(
    client(),
    new GetObjectCommand({
      ...object(key),
      ResponseContentDisposition: 'attachment; filename="recording.' + ext + '"',
      ResponseCacheControl: 'private, no-store',
    }),
    { expiresIn: 60 },
  )
}

export function reviewAudioKey(owner: string, job: string) {
  namespace(owner)
  if (!/^[a-f0-9-]{36}$/.test(job)) throw new Error('Invalid job')
  return 'reviews/' + owner + '/' + job + '/audio.pcm'
}

export async function readPCM(key: string, limit: number) {
  const { Body, ContentType, ContentLength } = await client().send(new GetObjectCommand(object(key)))
  if (!Body || ContentType !== 'audio/pcm' || !ContentLength || ContentLength % 2 || ContentLength > limit)
    throw new Error('Invalid review audio')
  const bytes = await Body.transformToByteArray()
  if (bytes.length !== ContentLength) throw new Error('Incomplete audio')
  return new Uint8Array(bytes).buffer
}

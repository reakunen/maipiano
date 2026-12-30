import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { create as createYoutubeDl } from 'youtube-dl-exec'
import { failure, sameSite } from '@/lib/account'
import { maxConverterMinutes } from '@/lib/convert-mp3'
import { youtubeUrl } from '@/lib/youtube'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const maxBytes = 100 * 1024 * 1024
const fallbackBins = ['/opt/homebrew/bin', '/usr/local/bin']

function executable(filePath: string) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function resolveBinary(name: string, envValue?: string, extraPaths: string[] = []) {
  const candidates = [
    envValue,
    ...extraPaths,
    ...(process.env.PATH || '')
      .split(path.delimiter)
      .filter(Boolean)
      .map((dir) => path.join(dir, name)),
    ...fallbackBins.map((dir) => path.join(dir, name)),
  ]
  for (const candidate of candidates) {
    if (candidate && executable(candidate)) return candidate
  }
  throw new Error(`${name} was not found.`)
}

function downloadName(file: string) {
  const base = path.basename(file).replace(/[^\w.\- ()[\]]+/g, '-').replace(/\.mp3$/i, '') || 'youtube'
  return base + '.mp3'
}

export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (!request.headers.get('content-type')?.startsWith('application/json')) return failure('Send JSON.', 415)

  const body = await request.json().catch(() => null)
  const url = typeof body?.url === 'string' ? youtubeUrl(body.url) : ''
  if (!url) return failure('Enter a YouTube video or Shorts link.', 400)

  const tempDir = path.join(os.tmpdir(), `yt-${randomUUID()}`)
  try {
    const ytDlpPath = resolveBinary('yt-dlp', process.env.YT_DLP_PATH, [
      path.join(process.cwd(), 'node_modules', 'youtube-dl-exec', 'bin', 'yt-dlp'),
    ])
    const ffmpegPath = resolveBinary('ffmpeg', process.env.FFMPEG_PATH)
    fs.mkdirSync(tempDir, { recursive: true })
    const youtubedl = createYoutubeDl(ytDlpPath)
    await youtubedl(url, {
      extractAudio: true,
      audioFormat: 'mp3',
      audioQuality: 0,
      output: path.join(tempDir, '%(title).80B.%(ext)s'),
      noPlaylist: true,
      restrictFilenames: true,
      ffmpegLocation: ffmpegPath,
      noWarnings: true,
      matchFilter: `duration <=? ${maxConverterMinutes * 60} & !is_live`,
      maxFilesize: '100M',
    })
    const mp3File = fs.readdirSync(tempDir).find((file) => file.endsWith('.mp3'))
    if (!mp3File) return failure(`Choose a video up to ${maxConverterMinutes} minutes long.`, 400)
    const filePath = path.join(tempDir, mp3File)
    const fileBuffer = fs.readFileSync(filePath)
    if (!fileBuffer.length) return failure('Could not download that video.', 500)
    if (fileBuffer.length > maxBytes) return failure('Choose a file up to 100 MB.', 400)
    const filename = downloadName(mp3File)
    return new Response(fileBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(fileBuffer.length),
        'Cache-Control': 'private, no-store',
      },
    })
  } catch {
    return failure('Could not download that video.', 500)
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

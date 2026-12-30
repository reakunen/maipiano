import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { link, mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { youtubeVideo } from '../../lib/youtube'

async function download(id: string, cwd: string) {
  const tools = join(homedir(), '.venvs', 'maipiano-video', 'bin')
  const args = [
    '--ignore-config',
    '--no-playlist',
    '--match-filters', '!is_live',
    '--js-runtimes', `node:${process.execPath}`,
    '--format', 'bestaudio/best',
    '--extract-audio',
    '--audio-format', 'mp3',
    '--audio-quality', '320K',
    '--postprocessor-args', 'ExtractAudio+ffmpeg_o:-ar 44100 -ac 2',
    '--embed-metadata',
    '--progress',
    '--output', 'audio.%(ext)s',
    '--', `https://www.youtube.com/watch?v=${id}`,
  ]
  const child = spawn('yt-dlp', args, {
    cwd,
    env: { ...process.env, PATH: [process.env.PATH, tools].join(delimiter) },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const [code, signal] = await once(child, 'close').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      throw new Error('Install yt-dlp using the video setup in docs/backend.md.')
    }
    throw error
  })
  if (code !== 0) throw new Error(`yt-dlp failed (${signal ?? 'exit ' + code}).`)
}

/** Local CLI only. The website uses the browser's audio decoder. */
export async function extractYouTubeAudio(url: string): Promise<string> {
  const video = youtubeVideo(url)
  if (!video) throw new Error('Supply a single YouTube video URL.')

  const directory = resolve('output', 'youtube-audio')
  const output = join(directory, video.id + '.mp3')
  if (existsSync(output)) throw new Error(`File already exists at ${output}`)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const staging = await mkdtemp(join(directory, '.extract-'))
  try {
    await download(video.id, staging)
    const audio = join(staging, 'audio.mp3')
    if (!(await stat(audio, { throwIfNoEntry: false }))?.size) {
      throw new Error('No MP3 was produced. Choose a finished video with audio.')
    }
    // Publish only the finished file. A concurrent run cannot replace it.
    await link(audio, output)
    return output
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

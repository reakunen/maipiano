import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CloudUpload, Link2, Pause, Play } from 'lucide-react'
import { convertMP3, decodeForMP3, formats, maxConverterMinutes } from '@/lib/convert-mp3'
import type { Trim } from '@/lib/transcribe'
import { initialClip, maxClipSeconds, youtubeVideo, type YouTubeVideo } from '@/lib/youtube'
import { timestamp, TrimTime } from './audio-trimmer'
import { loadPlayer, type Player } from './youtube-player'
import styles from './youtube-clip.module.css'

async function linkedSource(owner: string, video: string, action: 'check' | 'read', signal: AbortSignal) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(video))
  const digest = Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('')
  const response = await fetch('/api/transcribe/source', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-piano-user': owner },
    body: JSON.stringify({ digest, action }),
    signal,
  })
  if (!response.ok) throw new Error('Could not access this recording. Choose the matching file instead.')
  return response
}

export function YouTubeLink({
  signedIn,
  onSelect,
}: {
  signedIn: boolean
  onSelect: (video: YouTubeVideo) => void
}) {
  const [invalid, setInvalid] = useState(false)
  function preview(value: string) {
    const video = youtubeVideo(value)
    if (video) onSelect(video)
    else setInvalid(true)
  }
  return (
    <form
      className={styles.link}
      onSubmit={(event) => {
        event.preventDefault()
        preview(String(new FormData(event.currentTarget).get('video')))
      }}
      noValidate
    >
      <div className={styles.field}>
        <Link2 size={20} aria-hidden="true" />
        <input
          type="url"
          name="video"
          aria-label="YouTube link"
          placeholder="Paste a YouTube link"
          aria-describedby="youtube-note"
          autoComplete="off"
          aria-invalid={invalid}
          onChange={() => setInvalid(false)}
          onPaste={(event) => {
            const text = event.clipboardData.getData('text')
            const video = youtubeVideo(text)
            if (video) {
              event.preventDefault()
              onSelect(video)
            }
          }}
        />
        <button type="submit">
          Preview <ArrowRight size={16} />
        </button>
      </div>
      <small id="youtube-note">
        {signedIn
          ? 'Trim a YouTube preview and use a linked recording or a matching file.'
          : 'Trim a YouTube preview, then choose the matching audio or video file.'}
      </small>
      {invalid && (
        <p className="error" role="alert">
          Enter a YouTube video or Shorts link.
        </p>
      )}
    </form>
  )
}

type ClipProps = {
  video: YouTubeVideo
  owner?: string
  onBack: () => void
} & (
  | { onChoose: (file: File, trim?: Trim) => void; onConvert?: never }
  | { onConvert: (file: File, trim: Trim, audio: AudioBuffer) => void; onChoose?: never }
)

export function YouTubeClip({ video, owner, onBack, onChoose, onConvert }: ClipProps) {
  const converter = !!onConvert
  const limit = converter ? maxConverterMinutes * 60 : maxClipSeconds
  const container = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const player = useRef<Player | null>(null)
  const [duration, setDuration] = useState(0)
  const [clip, setClip] = useState(() => initialClip(video, Infinity, limit))
  const [playing, setPlaying] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'blocked'>('loading')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [linked, setLinked] = useState(false)
  useEffect(() => {
    if (!owner) return
    const check = new AbortController()
    linkedSource(owner, video.id, 'check', check.signal)
      .then((response) => response.json())
      .then((data) => {
        if (!check.signal.aborted) setLinked(data.available === true)
      })
      .catch(() => {
        if (!check.signal.aborted)
          setError('Could not check your linked recordings. You can still choose a file.')
      })
    return () => check.abort()
  }, [owner, video.id])

  const task = useRef<AbortController | null>(null)
  useEffect(() => {
    let active = true
    let known = false
    const timeout = window.setTimeout(blocked, 20000)
    function blocked() {
      if (active) setStatus('blocked')
    }
    function readDuration(target: Player) {
      if (!active || known) return
      const length = Math.floor(target.getDuration() * 10) / 10
      if (!Number.isFinite(length) || length < 1) return
      known = true
      setDuration(length)
      setClip(
        converter && !video.start && !video.end && length <= limit
          ? { start: 0, end: length }
          : initialClip(video, length, limit),
      )
    }
    loadPlayer()
      .then((api) => {
        if (!active || !container.current) return
        const mount = document.createElement('div')
        container.current.replaceChildren(mount)
        player.current = new api.Player(mount, {
          host: 'https://www.youtube-nocookie.com',
          videoId: video.id,
          playerVars: { origin: window.location.origin, playsinline: 1, start: video.start, rel: 0 },
          events: {
            onReady({ target }) {
              if (!active) return
              clearTimeout(timeout)
              setStatus('ready')
              readDuration(target)
            },
            onStateChange({ target, data }) {
              if (!active) return
              setPlaying(data === 1)
              readDuration(target)
            },
            onError: blocked,
          },
        })
      })
      .catch(blocked)
    return () => {
      active = false
      clearTimeout(timeout)
      task.current?.abort()
      player.current?.destroy()
      player.current = null
    }
  }, [video, converter, limit])

  function change(edge: keyof Trim, time: number) {
    if (busy || !duration) return
    if (playing) player.current?.pauseVideo()
    setError('')
    const value = Math.round(time * 10) / 10
    if (edge === 'start') {
      const start = Math.max(0, Math.min(duration - 1, value))
      const end = start + 1 > clip.end ? Math.min(duration, start + clip.end - clip.start) : clip.end
      setClip({ start, end: Math.min(start + limit, end) })
    } else {
      setClip({
        start: clip.start,
        end: Math.max(clip.start + 1, Math.min(duration, clip.start + limit, value)),
      })
    }
  }

  const { start, end } = clip
  // A source longer than the converter limit must be trimmed before importing.
  const excerptOnly = end > maxConverterMinutes * 60
  const useLinked = linked && !excerptOnly && !!owner
  async function attach(file?: File) {
    if (busy || (!file && !useLinked)) return
    if (playing) player.current?.pauseVideo()
    const controller = new AbortController()
    task.current = controller
    setBusy(file ? 'Checking file…' : 'Loading recording…')
    setError('')
    try {
      if (!file) {
        if (!owner) throw new Error('Sign in again to use the linked recording.')
        const response = await linkedSource(owner, video.id, 'read', controller.signal)
        const audio = await response.blob()
        controller.signal.throwIfAborted()
        file = new File([audio], 'Linked recording.mp3', { type: audio.type })
      }
      const source = await decodeForMP3(file, controller.signal)
      const expectedEnd = excerptOnly
        ? end - start
        : status === 'blocked'
          ? Math.min(end, source.duration)
          : end
      if (!excerptOnly && start >= source.duration)
        throw new Error('The selection starts after the recording ends.')
      if (excerptOnly && Math.abs(source.duration - expectedEnd) > 0.1)
        throw new Error('Choose a file trimmed to the selected length of ' + timestamp(expectedEnd) + '.')
      if (!excerptOnly && source.duration + 0.1 < expectedEnd)
        throw new Error('This file ends before the selection. Choose the full recording or shorten the clip.')
      const range = {
        start: excerptOnly ? 0 : start,
        end: Math.min(expectedEnd, Math.floor(source.duration * 1000) / 1000),
      }
      // Keep the original samples for trimming and encode once at the chosen export settings.
      if (onConvert) return onConvert(file, range, source)
      if (/\.(mp3|m4a|wav)$/i.test(file.name) && file.size <= 30 * 1024 * 1024 && source.duration <= 300) {
        onChoose(file, range)
        return
      }
      setBusy('Preparing clip…')
      const blob = await convertMP3(
        source,
        range,
        { bitrate: 192, fadeIn: 0, fadeOut: 0 },
        (n) => setBusy('Preparing clip ' + Math.round(n * 100) + '%'),
        controller.signal,
      )
      if (!controller.signal.aborted)
        onChoose(new File([blob], file.name.replace(/\.[^.]+$/, '.mp3'), { type: blob.type }))
    } catch (e) {
      if (!controller.signal.aborted) {
        setBusy('')
        setError(e instanceof Error ? e.message : 'Could not read the recording.')
      }
    }
  }

  return (
    <section className={styles.editor} aria-label="YouTube preview">
      <button className={styles.back} onClick={onBack}>
        <ArrowLeft size={16} /> {converter ? 'Back to converter' : 'Back to upload'}
      </button>
      <div className={styles.layout}>
        <div className={styles.screen} ref={container} />
        <div className={styles.controls}>
          <h2>Trim the video</h2>
          {status === 'blocked' ? (
            <>
              <p role="alert">
                YouTube couldn’t play this video here.{' '}
                {useLinked
                  ? 'Open your linked recording to review the audio instead.'
                  : 'Go back to choose your own recording or try another link.'}
              </p>
              {useLinked && (
                <button className="btn primary" disabled={!!busy} onClick={() => void attach()}>
                  {busy || 'Use linked recording'}
                </button>
              )}
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
            </>
          ) : !duration ? (
            <p role="status">
              {status === 'loading'
                ? 'Loading YouTube preview…'
                : 'Press play in the video to load the timeline.'}
            </p>
          ) : (
            <>
              <p>Drag the handles or enter times to select up to {limit / 60} minutes.</p>
              <div className={styles.track}>
                <div
                  style={{ left: (start / duration) * 100 + '%', right: (1 - end / duration) * 100 + '%' }}
                />
                {(['start', 'end'] as const).map((edge) => (
                  <input
                    key={edge}
                    type="range"
                    min={0}
                    max={duration}
                    step={0.1}
                    disabled={!!busy}
                    value={clip[edge]}
                    aria-label={'Clip ' + edge}
                    aria-valuetext={timestamp(clip[edge])}
                    onChange={(e) => change(edge, e.currentTarget.valueAsNumber)}
                  />
                ))}
              </div>
              <fieldset className={styles.times} disabled={!!busy}>
                <TrimTime label="Start" value={start} onCommit={(value) => change('start', value)} />
                <button
                  type="button"
                  aria-label={playing ? 'Pause preview' : 'Play selection'}
                  onClick={() => {
                    if (playing) player.current?.pauseVideo()
                    else
                      player.current?.loadVideoById({
                        videoId: video.id,
                        startSeconds: start,
                        endSeconds: end,
                      })
                  }}
                >
                  {playing ? <Pause size={18} /> : <Play size={18} />}
                </button>
                <TrimTime label="End" value={end} onCommit={(value) => change('end', value)} />
              </fieldset>
              <small className={styles.selected}>{timestamp(end - start)} selected</small>
              <p>
                {excerptOnly
                  ? 'This selection goes past the 10-minute file limit. Trim your own recording to the selected times first, then choose that clip.'
                  : useLinked
                    ? 'Use your private recording linked to this video to review the selected audio.'
                    : 'YouTube is for preview only. Choose the same recording from your device to apply these times and review the audio.'}
              </p>
              <input
                hidden
                ref={input}
                type="file"
                accept={formats}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void attach(file)
                  e.target.value = ''
                }}
              />
              {useLinked && (
                <button className="btn primary" disabled={!!busy} onClick={() => void attach()}>
                  {busy || 'Use linked recording'}
                </button>
              )}
              <button
                className={useLinked ? 'btn secondary' : 'btn primary'}
                disabled={!!busy}
                onClick={() => input.current?.click()}
              >
                <CloudUpload size={19} />{' '}
                {(!useLinked && busy) || (excerptOnly ? 'Choose trimmed clip' : 'Choose matching file')}
              </button>
              <small>Audio or video up to 100 MB and {maxConverterMinutes} minutes.</small>
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  )
}

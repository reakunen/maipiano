import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Link2, Pause, Play } from 'lucide-react'
import { convertMP3, decodeForMP3, formats, maxConverterMinutes } from '@/lib/convert-mp3'
import { recordingLabels, recordingTypes, type RecordingType } from '@/lib/score'
import { useShop } from './shop-context'
import type { Trim } from '@/lib/transcribe'
import {
  initialClip,
  maxClipSeconds,
  recordingExtensions,
  youtubeVideo,
  type YouTubeVideo,
} from '@/lib/youtube'
import { timestamp, TrimTime } from './audio-trimmer'
import { loadPlayer, type Player } from './youtube-player'
import styles from './youtube-clip.module.css'
import offer from './transcription-offer.module.css'

async function downloadRecording(owner: string | undefined, videoId: string, signal: AbortSignal) {
  // Keep the selection, playlist and sharing parameters out of the request.
  const response = await fetch('/api/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(owner && { 'x-piano-user': owner }) },
    body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=' + videoId }),
    signal,
  })
  if (response.status === 404) return
  if (response.status === 401) throw new Error('Sign in again to use your recordings.')
  if (!response.ok) throw new Error('Could not load this recording. Please try again.')
  const type = response.headers.get('Content-Type')?.split(';')[0]
  const ext = type && recordingExtensions[type]
  const bytesExpected = Number(response.headers.get('Content-Length'))
  if (!ext || bytesExpected > 100 * 1024 * 1024) {
    await response.body?.cancel()
    throw new Error('This recording format or size is unsupported.')
  }
  const blob = await response.blob()
  if (!blob.size || (bytesExpected && blob.size !== bytesExpected))
    throw new Error('Incomplete recording. Please try again.')
  return new File([blob], 'YouTube recording.' + ext, { type })
}

export function YouTubeLink({ onSelect }: { onSelect: (video: YouTubeVideo) => void }) {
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
  | {
      onChoose: (file: File, trim: Trim | undefined, kind: RecordingType, review: boolean) => void
      onConvert?: never
    }
  | { onConvert: (file: File, trim: Trim, audio: AudioBuffer) => void; onChoose?: never }
)

export function YouTubeClip({ video, owner, onBack, onChoose, onConvert }: ClipProps) {
  const converter = !!onConvert
  const limit = converter ? maxConverterMinutes * 60 : maxClipSeconds
  const container = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const { openAccount, store } = useShop()
  const player = useRef<Player | null>(null)
  const [duration, setDuration] = useState(0)
  const [clip, setClip] = useState(() => initialClip(video, Infinity, limit))
  const [playing, setPlaying] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'blocked'>('loading')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [kind, setKind] = useState<RecordingType>('unsure')
  const [review, setReview] = useState(false)
  const [missing, setMissing] = useState(false)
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
      setClip(initialClip(video, length, limit))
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
  }, [video, limit])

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
  const tooLate = end > maxConverterMinutes * 60

  async function prepare(localFile?: File) {
    if (busy || tooLate) return
    if (playing) player.current?.pauseVideo()
    const controller = new AbortController()
    task.current = controller
    const { signal } = controller
    setBusy(localFile ? 'Reading file…' : 'Downloading recording…')
    if (!localFile) setMissing(false)
    setError('')
    try {
      const file = localFile ?? (await downloadRecording(owner, video.id, signal))
      signal.throwIfAborted()
      if (!file) {
        setMissing(true)
        return
      }
      setBusy(file.type.startsWith('video/') ? 'Extracting audio on this device…' : 'Reading audio…')
      const source = await decodeForMP3(file, signal)
      const expectedEnd = duration ? end : initialClip(video, source.duration, limit).end
      if (start >= source.duration) throw new Error('The selection starts after the recording ends.')
      if ((duration || video.end) && source.duration + 0.1 < end)
        throw new Error('The recording ends before this selection. Shorten the clip and try again.')
      const range = {
        start,
        end: Math.min(expectedEnd, Math.floor(source.duration * 1000) / 1000),
      }
      // Keep the original samples for trimming and encode once at the chosen export settings.
      if (onConvert) return onConvert(file, range, source)
      if (file.type.startsWith('audio/') && file.size <= 30 * 1024 * 1024 && source.duration <= 300) {
        onChoose(file, range, kind, review)
        return
      }
      setBusy('Preparing clip…')
      const blob = await convertMP3(
        source,
        range,
        { bitrate: 320, fadeIn: 0, fadeOut: 0 },
        (n) => setBusy('Preparing clip ' + Math.round(n * 100) + '%'),
        controller.signal,
      )
      if (!signal.aborted)
        onChoose(new File([blob], 'YouTube clip.mp3', { type: blob.type }), undefined, kind, review)
    } catch (e) {
      if (!signal.aborted && !(e instanceof DOMException && e.name === 'AbortError'))
        setError(e instanceof Error ? e.message : 'Could not read the recording.')
    } finally {
      if (!signal.aborted) setBusy('')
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
            <p role="alert">YouTube couldn’t play this video here. You can still check for audio.</p>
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
            </>
          )}
          {!converter && (
            <label className={styles.kind}>
              Recording
              <select
                aria-label="Recording"
                disabled={!!busy}
                value={kind}
                onChange={(event) => setKind(event.target.value as RecordingType)}
              >
                {recordingTypes.map((type) => (
                  <option key={type} value={type}>
                    {recordingLabels[type]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!converter && store.audioReview && (
            <label className={offer.preferences}>
              <input
                type="checkbox"
                disabled={!!busy}
                checked={review}
                onChange={(event) => setReview(event.target.checked)}
              />
              Send audio to OpenAI for GPT piano transcription
            </label>
          )}
          {tooLate ? (
            <p role="status">Move the selection within the first {maxConverterMinutes} minutes.</p>
          ) : converter && missing ? (
            <p role="status">Choose your audio or video file to convert this selection on your device.</p>
          ) : (
            <button className="btn primary" disabled={!!busy} onClick={() => void prepare()}>
              {busy || (converter ? 'Convert to MP3' : 'Transcribe audio')}
            </button>
          )}
          {converter && !tooLate && (
            <>
              <input
                hidden
                ref={fileInput}
                type="file"
                accept={formats}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) void prepare(file)
                }}
              />
              <button
                className={missing ? 'btn primary' : 'inline-link'}
                disabled={!!busy}
                onClick={() => fileInput.current?.click()}
              >
                {missing && busy ? busy : 'Use a file from this device'}
              </button>
            </>
          )}
          {!converter && missing && !tooLate && !busy && (
            <div className={styles.missing} role="status">
              <p>This link has no recording in MaiPiano’s library.</p>
              <button className="inline-link" onClick={onBack}>
                Try another link
              </button>
              {!owner && (
                <button className="inline-link" onClick={openAccount}>
                  Sign in to check your private recordings
                </button>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

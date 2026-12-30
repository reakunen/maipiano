import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CloudUpload, Link2, Pause, Play } from 'lucide-react'
import { convertMP3, decodeForMP3, formats, maxConverterMinutes } from '@/lib/convert-mp3'
import type { Trim } from '@/lib/transcribe'
import { initialClip, maxClipSeconds, youtubeVideo, type YouTubeVideo } from '@/lib/youtube'
import { timestamp, TrimTime } from './audio-trimmer'
import { loadPlayer, type Player } from './youtube-player'
import styles from './youtube-clip.module.css'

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
        Trim a YouTube preview, then choose the matching audio or video file to transcribe.
      </small>
      {invalid && (
        <p className="error" role="alert">
          Enter a YouTube video or Shorts link.
        </p>
      )}
    </form>
  )
}

export function YouTubeClip({
  video,
  onBack,
  onChoose,
}: {
  video: YouTubeVideo
  onBack: () => void
  onChoose: (file: File, trim?: Trim) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const player = useRef<Player | null>(null)
  const [duration, setDuration] = useState(0)
  const [clip, setClip] = useState(() => initialClip(video, Infinity))
  const [playing, setPlaying] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'blocked'>('loading')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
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
      setClip(initialClip(video, length))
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
  }, [video])

  function change(edge: keyof Trim, time: number) {
    if (busy || !duration) return
    if (playing) player.current?.pauseVideo()
    setError('')
    const value = Math.round(time * 10) / 10
    if (edge === 'start') {
      const start = Math.max(0, Math.min(duration - 1, value))
      const end = start + 1 > clip.end ? Math.min(duration, start + clip.end - clip.start) : clip.end
      setClip({ start, end: Math.min(start + maxClipSeconds, end) })
    } else {
      setClip({
        start: clip.start,
        end: Math.max(clip.start + 1, Math.min(duration, clip.start + maxClipSeconds, value)),
      })
    }
  }

  const { start, end } = clip
  // A source longer than the converter limit must be trimmed before importing.
  const excerptOnly = end > maxConverterMinutes * 60
  async function attach(file?: File) {
    if (!file || busy) return
    if (playing) player.current?.pauseVideo()
    const controller = new AbortController()
    task.current = controller
    setBusy('Checking file…')
    setError('')
    try {
      const source = await decodeForMP3(file, controller.signal)
      const expectedEnd = excerptOnly ? end - start : end
      if (excerptOnly && Math.abs(source.duration - expectedEnd) > 0.1)
        throw new Error('Choose a file trimmed to the selected length of ' + timestamp(expectedEnd) + '.')
      if (!excerptOnly && source.duration + 0.1 < end)
        throw new Error('This file ends before the selection. Choose the full recording or shorten the clip.')
      const range = {
        start: excerptOnly ? 0 : start,
        end: Math.min(expectedEnd, Math.floor(source.duration * 1000) / 1000),
      }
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
        <ArrowLeft size={16} /> Back to upload
      </button>
      <div className={styles.layout}>
        <div className={styles.screen} ref={container} />
        <div className={styles.controls}>
          <h2>Trim the video</h2>
          {status === 'blocked' ? (
            <p role="alert">
              YouTube couldn’t play this video here. Go back to upload your recording directly or try another
              link.
            </p>
          ) : !duration ? (
            <p role="status">
              {status === 'loading'
                ? 'Loading YouTube preview…'
                : 'Press play in the video to load the timeline.'}
            </p>
          ) : (
            <>
              <p>Drag the handles or enter times to select up to 5 minutes.</p>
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
                  : 'YouTube is for preview only. Choose the same recording from your device to apply these times and review the audio.'}
              </p>
              <input
                hidden
                ref={input}
                type="file"
                accept={formats}
                onChange={(e) => {
                  void attach(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              <button className="btn primary" disabled={!!busy} onClick={() => input.current?.click()}>
                <CloudUpload size={19} />{' '}
                {busy || (excerptOnly ? 'Choose trimmed clip' : 'Choose matching file')}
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

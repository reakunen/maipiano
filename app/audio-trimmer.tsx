import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { Pause, Play, Repeat, RotateCcw, Scissors } from 'lucide-react'
import { fadeTimes } from '@/lib/convert-mp3'
import { time } from '@/lib/library'
import { sampleRate } from '@/lib/notation'
import type { PreparedAudio, Trim } from '@/lib/transcribe'
import styles from './audio-trimmer.module.css'

export function timestamp(seconds: number) {
  const tenths = Math.round(seconds * 10)
  return (
    Math.floor(tenths / 600) +
    ':' +
    String(Math.floor(tenths / 10) % 60).padStart(2, '0') +
    '.' +
    (tenths % 10)
  )
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function TrimTime({
  label,
  value,
  onCommit,
}: {
  label: string
  value: number
  onCommit: (time: number) => void
}) {
  const [draft, setDraft] = useState<string>()
  return (
    <label>
      {label}{' '}
      <input
        aria-label={label + ' time'}
        title="Enter minutes:seconds or total seconds"
        inputMode="decimal"
        value={draft ?? timestamp(value)}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            event.preventDefault()
            setDraft(undefined)
          }
        }}
        onBlur={() => {
          const parts = draft
            ?.trim()
            .replace(',', '.')
            .match(/^(?:(\d+):)?(\d+(?:\.\d*)?|\.\d+)$/)
          if (parts && (!parts[1] || Number(parts[2]) < 60))
            onCommit(Number(parts[1] ?? 0) * 60 + Number(parts[2]))
          setDraft(undefined)
        }}
      />
    </label>
  )
}

function peaks(audio: PreparedAudio | AudioBuffer, count: number) {
  const channels =
    'mono' in audio
      ? [audio.mono]
      : Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i))
  const length = channels[0].length
  const heights = new Float32Array(count)
  let max = 0
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i * length) / count)
    const end = Math.floor(((i + 1) * length) / count)
    let peak = 0
    for (const samples of channels)
      for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs(samples[j]))
    heights[i] = peak
    max = Math.max(max, peak)
  }
  return Array.from(heights, (value, i) => {
    const height = max ? Math.max(1, 44 * Math.sqrt(value / max)) : 1
    return 'M' + (i * 4 + 2) + ' ' + (50 - height) + 'v' + 2 * height
  }).join('')
}

export function AudioTrimmer({
  audio,
  trim,
  onTrim,
  converter,
}: {
  audio: PreparedAudio | AudioBuffer
  trim?: Trim
  onTrim?: (range?: Trim) => void
  converter?: { fadeIn: number; fadeOut: number; busy: boolean }
}) {
  const { duration } = audio
  const { start, end } = trim ?? { start: 0, end: duration }
  const track = useRef<HTMLDivElement>(null)
  const [bars, setBars] = useState(120)
  const path = useMemo(() => peaks(audio, bars), [audio, bars])
  const [position, setPosition] = useState(start)
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(false)
  const looping = useRef(false)
  const { fadeIn = 0, fadeOut = 0, busy = false } = converter ?? {}
  const [error, setError] = useState(false)
  const player = useRef<{ context: AudioContext; buffer: AudioBuffer } | undefined>(undefined)
  const source = useRef<AudioBufferSourceNode | undefined>(undefined)
  const frame = useRef(0)
  const grip = useRef(0)

  function stop() {
    cancelAnimationFrame(frame.current)
    if (source.current) {
      source.current.onended = null
      source.current.stop()
      source.current = undefined
    }
  }

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setBars(Math.max(1, Math.round(entry.contentRect.width / 4))),
    )
    observer.observe(track.current!)
    return () => {
      observer.disconnect()
      stop()
      void player.current?.context.close()
      player.current = undefined
    }
  }, [])

  useEffect(() => {
    stop()
    setPlaying(false)
  }, [fadeIn, fadeOut, busy])

  function play(from: number) {
    stop()
    setError(false)
    try {
      if (!player.current) {
        const context = new AudioContext()
        const buffer = 'mono' in audio ? context.createBuffer(1, audio.mono.length, sampleRate) : audio
        if ('mono' in audio) buffer.getChannelData(0).set(audio.mono)
        player.current = { context, buffer }
      }
      const { context, buffer } = player.current
      const node = context.createBufferSource()
      node.buffer = buffer
      const offset = from >= end ? start : from
      const now = context.currentTime
      if (fadeIn || fadeOut) {
        const { attack, release } = fadeTimes(end - start, fadeIn, fadeOut)
        const volume = context.createGain()
        const elapsed = offset - start
        const left = end - offset
        const initial = elapsed < attack ? elapsed / attack : left < release ? left / release : 1
        volume.gain.setValueAtTime(initial, now)
        if (elapsed < attack) volume.gain.linearRampToValueAtTime(1, now + attack - elapsed)
        if (release) {
          if (left > release) volume.gain.setValueAtTime(1, now + left - release)
          volume.gain.linearRampToValueAtTime(0, now + left)
        }
        node.connect(volume).connect(context.destination)
      } else node.connect(context.destination)
      source.current = node
      void context.resume().catch(() => {
        if (source.current !== node) return
        stop()
        setPlaying(false)
        setError(true)
      })
      node.onended = () => {
        if (source.current !== node) return
        cancelAnimationFrame(frame.current)
        source.current = undefined
        if (looping.current) return play(start)
        setPosition(end)
        setPlaying(false)
      }
      node.start(now, offset, end - offset)
      setPlaying(true)
      function tick() {
        setPosition(Math.min(end, offset + context.currentTime - now))
        frame.current = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      stop()
      setPlaying(false)
      setError(true)
    }
  }

  function seek(time: number) {
    const next = clamp(time, start, end)
    if (playing && next < end) play(next)
    else {
      stop()
      setPlaying(false)
      setPosition(next)
    }
  }

  const minimum = Math.min(0.1, duration)
  function cut(edge: keyof Trim, seconds: number) {
    stop()
    setPlaying(false)
    const rounded = Math.round(seconds * 10) / 10
    const next =
      edge === 'start'
        ? { start: clamp(rounded, 0, end - minimum), end }
        : {
            start,
            end: seconds >= duration ? duration : clamp(rounded, start + minimum, duration),
          }
    setPosition(next.start)
    onTrim?.(next.start === 0 && next.end === duration ? undefined : next)
  }

  function handle(edge: keyof Trim) {
    const left = edge === 'start'
    const value = left ? start : end
    const min = left ? 0 : start + minimum
    const max = left ? end - minimum : duration
    const move = (event: PointerEvent<HTMLDivElement>) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
      const rect = track.current!.getBoundingClientRect()
      cut(edge, ((event.clientX - grip.current - rect.left) / rect.width) * duration)
    }
    return (
      <div
        role="slider"
        tabIndex={0}
        aria-label={'Trim ' + edge}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={timestamp(value)}
        className={left ? styles.start : styles.end}
        style={{ left: (value / duration) * 100 + '%' }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          const rect = e.currentTarget.getBoundingClientRect()
          grip.current = e.clientX - (left ? rect.right : rect.left)
          e.currentTarget.setPointerCapture(e.pointerId)
          e.currentTarget.focus({ preventScroll: true })
        }}
        onPointerMove={move}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 1 : 0.1
          const keys: Record<string, number> = {
            ArrowRight: value + step,
            ArrowUp: value + step,
            ArrowLeft: value - step,
            ArrowDown: value - step,
            Home: min,
            End: max,
          }
          if (!Object.hasOwn(keys, e.key)) return
          e.preventDefault()
          cut(edge, keys[e.key])
        }}
      />
    )
  }

  const left = (start / duration) * 100 + '%'
  const right = ((duration - end) / duration) * 100 + '%'
  // Keep ruler labels at least 54 pixels apart as the waveform resizes.
  const interval = [1, 2, 5, 10, 15, 30, 60, 120].find((step) => (bars * 4 * step) / duration >= 54) ?? 120
  function togglePlayback() {
    if (!playing) return play(position)
    stop()
    setPlaying(false)
  }
  const graph = (
    <svg aria-hidden="true" viewBox={'0 0 ' + bars * 4 + ' 100'} preserveAspectRatio="none">
      <path d={path} stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  )
  const playButton = (
    <button
      type="button"
      className={styles.play}
      aria-label={playing ? 'Pause selection' : 'Play selection'}
      onClick={togglePlayback}
    >
      {playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
    </button>
  )
  const waveform = (
    <div className={styles.track} ref={track}>
      {graph}
      <div
        className={styles.active}
        style={{
          clipPath: onTrim
            ? 'inset(0 ' + right + ' 0 ' + left + ')'
            : 'inset(0 ' + (100 - (position / duration) * 100) + '% 0 0)',
        }}
      >
        {graph}
      </div>
      <div className={styles.cursor} style={{ left: (position / duration) * 100 + '%' }} />
      <input
        type="range"
        min={0}
        max={duration}
        step="any"
        value={position}
        aria-label="Seek recording"
        aria-valuetext={timestamp(position)}
        onChange={(e) => seek(e.currentTarget.valueAsNumber)}
        onKeyDown={(e) => {
          if (e.key === ' ') {
            e.preventDefault()
            if (!e.repeat) togglePlayback()
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            seek(position + (e.key === 'ArrowLeft' ? -1 : 1))
          }
        }}
      />
      {onTrim && handle('start')}
      {onTrim && handle('end')}
    </div>
  )
  if (!onTrim)
    return (
      <div className={styles.preview} role="group" aria-label="Preview selection">
        {playButton}
        {waveform}
        <span>
          {timestamp(position)} / {timestamp(duration)}
        </span>
        {error && (
          <p role="alert" className="error">
            Playback failed. Try playing the selection again.
          </p>
        )}
      </div>
    )
  return (
    <div className={styles.editor} data-converter={!!converter} role="group" aria-label="Audio selection">
      <div className={styles.transport}>
        <div className={styles.playback}>
          {playButton}
          {converter && (
            <button
              type="button"
              className={styles.loop}
              aria-label="Loop selection"
              title="Loop selection"
              aria-pressed={loop}
              onClick={() => {
                looping.current = !loop
                setLoop(!loop)
              }}
            >
              <Repeat size={17} />
            </button>
          )}
          <span>
            <b>{timestamp(position)}</b> / {timestamp(duration)}
          </span>
        </div>
        <span className={styles.hint}>Drag the handles to trim. Click the waveform to seek.</span>
        <span className={styles.selection}>
          <Scissors size={15} />
          {timestamp(end - start)} selected
        </span>
      </div>
      <div className={styles.ruler} aria-hidden="true">
        {Array.from({ length: Math.floor(duration / interval) + 1 }, (_, i) => (
          <span key={i} style={{ left: ((i * interval) / duration) * 100 + '%' }}>
            {time(i * interval)}
          </span>
        ))}
      </div>
      {waveform}
      <div className={styles.times}>
        {converter ? (
          <TrimTime label="Start" value={start} onCommit={(time) => cut('start', time)} />
        ) : (
          <span>
            Start <b>{timestamp(start)}</b>
          </span>
        )}
        <button
          type="button"
          disabled={!trim}
          onClick={() => {
            stop()
            setPlaying(false)
            setPosition(0)
            onTrim()
          }}
        >
          <RotateCcw size={13} /> Reset
        </button>
        {converter ? (
          <TrimTime label="End" value={end} onCommit={(time) => cut('end', time)} />
        ) : (
          <span>
            End <b>{timestamp(end)}</b>
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="error">
          Playback failed. Try playing the selection again.
        </p>
      )}
    </div>
  )
}

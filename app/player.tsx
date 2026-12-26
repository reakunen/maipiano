import { useState, useEffect, useRef, useCallback } from 'react'
import { FileMusic, LoaderCircle, Pause, Play, X } from 'lucide-react'
import { type Item, type Remote, title, sheetPreview, readScore, time } from '@/lib/library'

export type PlaybackSource = 'preview' | 'excerpt' | 'letter' | 'full'

export function usePlayer(notify: (text: string) => void) {
  const [current, setCurrent] = useState<Item | Remote>()
  const [cover, setCover] = useState<string>()
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [position, setPosition] = useState(0)
  const [length, setLength] = useState<number>()
  const ref = useRef<HTMLAudioElement | null>(null)
  const source = useRef<PlaybackSource>('preview')
  const pendingStart = useRef(0)
  function dispose() {
    const old = ref.current
    if (old) {
      ref.current = null
      old.pause()
      if (old.src.startsWith('blob:')) URL.revokeObjectURL(old.src)
    }
  }
  useEffect(() => dispose, [])
  function stop() {
    dispose()
    setCurrent(undefined)
    setCover(undefined)
    setPlaying(false)
    setLoading(false)
    setPosition(0)
    setLength(undefined)
  }
  async function play(audio: HTMLAudioElement) {
    try {
      await audio.play()
    } catch (error) {
      // Pausing while the media is buffering also rejects the pending play request.
      if (ref.current === audio && !(error instanceof DOMException && error.name === 'AbortError'))
        notify('Press play again to listen.')
    }
  }
  // The piano roll reads the media clock between React's slower timeupdate events.
  const currentTime = useCallback(() => ref.current?.currentTime ?? 0, [])
  async function toggle(
    item: Item | Remote,
    mode: PlaybackSource = 'preview',
    start?: number,
    autoplay = true,
  ) {
    let audio = ref.current
    if (current?.id === item.id && audio && source.current === mode) {
      if (start !== undefined) {
        pendingStart.current = start
        setPosition(start)
        if (!loading) audio.currentTime = start
      }
      if (loading) return
      if (audio.paused) await play(audio)
      else if (start === undefined) audio.pause()
      return
    }
    stop()
    source.current = mode
    pendingStart.current = start ?? 0
    setPosition(pendingStart.current)
    audio = new Audio()
    ref.current = audio
    setCurrent(item)
    setLoading(true)
    audio.ontimeupdate = () => {
      if (ref.current === audio) setPosition(audio.currentTime)
    }
    audio.ondurationchange = () => {
      if (ref.current === audio && isFinite(audio.duration)) setLength(audio.duration)
    }
    audio.onplay = () => {
      if (ref.current === audio) setPlaying(true)
    }
    audio.onpause = () => {
      if (ref.current === audio) setPlaying(false)
    }
    audio.onended = () => {
      if (ref.current === audio) stop()
    }
    try {
      if (mode === 'letter') {
        audio.src = '/practice/' + item.id + '.mp3'
      } else if (mode === 'preview' && 'preview' in item && item.preview) {
        audio.src = '/previews/' + item.id + '.mp3'
      } else {
        const [{ practiceAudio }, score] = await Promise.all([
          import('@/lib/piano'),
          readScore(item, mode !== 'full'),
        ])
        if (ref.current !== audio) return
        // Personal scores use the same level and style settings as downloads.
        const arranged = 'composer' in item ? score : (await import('@/lib/engraving')).edition(score)
        const blob = await practiceAudio(arranged, mode === 'full' ? Infinity : 30)
        if (ref.current !== audio) return
        audio.src = URL.createObjectURL(blob)
      }
      audio.onerror = () => {
        if (ref.current !== audio) return
        stop()
        notify('Preview unavailable. Please try again.')
      }
      if (pendingStart.current) audio.currentTime = pendingStart.current
      setLoading(false)
      if (autoplay) await play(audio)
    } catch {
      if (ref.current === audio) {
        stop()
        notify('Preview unavailable. Please try again.')
      }
    }
  }
  function button(item: Item | Remote, label = false, mode: PlaybackSource = 'preview') {
    const busy = current?.id === item.id && loading
    const active = current?.id === item.id && playing
    return (
      <button
        className={label ? 'btn listen' : 'round play'}
        disabled={busy}
        onClick={() => toggle(item, mode)}
        aria-label={(active ? 'Pause ' : 'Play ') + title(item)}
      >
        {busy ? (
          <LoaderCircle className="spin" size={18} />
        ) : active ? (
          <Pause size={17} fill="currentColor" />
        ) : (
          <Play size={17} fill="currentColor" style={{ marginLeft: 2 }} />
        )}
        {label && (busy ? 'Preparing…' : active ? 'Pause' : 'Preview')}
      </button>
    )
  }
  function seek(seconds: number) {
    if (ref.current) {
      ref.current.currentTime = seconds
      setPosition(seconds)
    }
  }
  // Media timeupdate can lag the downbeat by 250 ms. Take an extra
  // reading at the next bar line without re-rendering on every frame.
  const syncAt = useCallback((seconds: number) => {
    const audio = ref.current
    if (!audio) return
    const timer = window.setTimeout(
      () => {
        if (audio === ref.current) setPosition(audio.currentTime)
      },
      Math.max(16, (seconds - audio.currentTime) * 1000),
    )
    return () => window.clearTimeout(timer)
  }, [])
  const setLoop = useCallback((value: boolean) => {
    if (ref.current) ref.current.loop = value
  }, [])
  const artwork = current && 'composer' in current ? sheetPreview(current) : cover
  const player = current && (
    <aside className="player" aria-label="Audio preview">
      {artwork ? (
        <img src={artwork} className={cover ? 'transcription-cover' : undefined} alt="" />
      ) : (
        <FileMusic size={24} />
      )}
      <div className="track">
        <strong>{title(current)}</strong>
        <small>
          {'preview' in current && current.preview
            ? current.preview.kind + ' · ' + current.preview.credit
            : 'Score playback'}
        </small>
      </div>
      {button(current)}
      <span>{time(position)}</span>
      <input
        type="range"
        aria-label="Playback position"
        min="0"
        max={length ?? 30}
        step=".1"
        value={position}
        disabled={loading}
        onChange={(e) => {
          seek(Number(e.target.value))
        }}
      />
      <span>{time(length ?? 30)}</span>
      <button className="icon" aria-label="Close player" onClick={stop}>
        <X size={19} />
      </button>
    </aside>
  )
  return {
    button,
    player,
    stop,
    current,
    setCover,
    seek,
    length,
    position,
    loading,
    setLoop,
    toggle,
    playing,
    syncAt,
    currentTime,
  }
}

import { useState, useEffect, useRef } from 'react'
import { LoaderCircle, Pause, Play, X } from 'lucide-react'
import { type Item, type Remote, title, artwork, readScore, time } from '@/lib/library'

export function usePlayer(notify: (text: string) => void) {
  const [current, setCurrent] = useState<Item | Remote>()
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [position, setPosition] = useState(0)
  const [length, setLength] = useState(30)
  const ref = useRef<HTMLAudioElement | null>(null)
  function dispose() {
    const old = ref.current
    if (old) {
      ref.current = null
      old.pause()
      URL.revokeObjectURL(old.src)
    }
  }
  useEffect(() => dispose, [])
  function stop() {
    dispose()
    setCurrent(undefined)
    setPlaying(false)
    setLoading(false)
    setPosition(0)
  }
  async function toggle(item: Item | Remote) {
    let audio = ref.current
    if (current?.id === item.id && audio) {
      if (loading) return
      if (!audio.paused) audio.pause()
      else await audio.play().catch(() => notify('Press play again to listen.'))
      return
    }
    stop()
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
      const [{ previewAudio }, score] = await Promise.all([import('@/lib/exports'), readScore(item, true)])
      if (ref.current !== audio) return
      const blob = await previewAudio(score)
      if (ref.current !== audio) return
      audio.src = URL.createObjectURL(blob)
      setLoading(false)
      await audio.play().catch(() => {
        if (ref.current === audio) notify('Press play to start your preview.')
      })
    } catch {
      if (ref.current === audio) {
        stop()
        notify('Preview unavailable. Please try again.')
      }
    }
  }
  function button(item: Item | Remote, label = false) {
    const busy = current?.id === item.id && loading
    const active = current?.id === item.id && playing
    return (
      <button
        className={label ? 'btn listen' : 'round play'}
        disabled={busy}
        onClick={() => toggle(item)}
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
  const player = current && (
    <aside className="player" aria-label="Audio preview">
      <img src={artwork(current)} alt="" />
      <div className="track">
        <strong>{title(current)}</strong>
        <small>Audio preview</small>
      </div>
      {button(current)}
      <span>{time(position)}</span>
      <input
        type="range"
        aria-label="Playback position"
        min="0"
        max={length}
        step=".1"
        value={position}
        disabled={loading}
        onChange={(e) => {
          if (ref.current) ref.current.currentTime = Number(e.target.value)
        }}
      />
      <span>{time(length)}</span>
      <button className="icon" aria-label="Close player" onClick={stop}>
        <X size={19} />
      </button>
    </aside>
  )
  return { button, player, stop, current }
}

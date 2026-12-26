'use client'

import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import styles from './piano-roll.module.css'

export type RollNote = {
  pitch: number
  start: number
  end: number
  velocity: number
  staff: 1 | 2
}

type Props = {
  notes: readonly RollNote[]
  position: number
  playing: boolean
  currentTime: () => number
}

const hands = {
  1: { face: '#b293ff', shade: '#7959e0', light: '#e5d9ff' },
  2: { face: '#52dec9', shade: '#199eab', light: '#bcfff1' },
}

const isBlack = (pitch: number) => [1, 3, 6, 8, 10].includes(pitch % 12)

// Keep the same keyboard throughout a piece, with room beyond the outermost notes.
function keyboard(notes: readonly RollNote[], width: number) {
  let low = 108
  let high = 21
  for (const note of notes) {
    low = Math.min(low, note.pitch)
    high = Math.max(high, note.pitch)
  }
  const span = Math.min(87, Math.max(high - low + 6, width < 600 ? 35 : 47))
  let first = Math.max(21, Math.min(108 - span, Math.floor((low + high - span) / 2)))
  let last = first + span
  if (isBlack(first)) first--
  if (isBlack(last)) last++
  const pitches = Array.from({ length: last - first + 1 }, (_, i) => first + i)
  const unit = width / pitches.filter((pitch) => !isBlack(pitch)).length
  let white = 0
  const keys = pitches.map((pitch) => {
    const black = isBlack(pitch)
    const center = (black ? white : white++ + 0.5) * unit
    return { pitch, center, black, width: unit * (black ? 0.62 : 1) }
  })
  return { first, keys, unit }
}

function renderer(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, notes: readonly RollNote[]) {
  const { clientWidth: width, clientHeight: height } = canvas
  const ratio = Math.min(2, window.devicePixelRatio)
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  ctx.scale(ratio, ratio)

  const { keys, first, unit } = keyboard(notes, width)
  const keyHeight = Math.min(height * 0.24, 156, Math.max(70, unit * 4))
  const strike = height - keyHeight
  const speed = strike / Math.min(6, Math.max(3, strike / 110))
  const order = [...keys].sort((a, b) => Number(a.black) - Number(b.black))
  const active = new Map<number, RollNote>()
  const ivory = ctx.createLinearGradient(0, strike, 0, height)
  ivory.addColorStop(0, '#bebdca')
  ivory.addColorStop(0.12, '#efedf6')
  ivory.addColorStop(0.86, '#fffefa')
  ivory.addColorStop(1, '#dddbe7')
  const ebony = ctx.createLinearGradient(0, strike, 0, strike + keyHeight * 0.62)
  ebony.addColorStop(0, '#0c0b11')
  ebony.addColorStop(0.85, '#292733')
  ebony.addColorStop(1, '#514e5e')

  // A later note can finish before an earlier chord. Search cumulative release
  // times so seeks include all sustained notes, even in a long score.
  let latest = 0
  const releases = notes.map((note) => (latest = Math.max(latest, note.end)))
  function firstVisible(time: number) {
    let lo = 0
    let hi = releases.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (releases[mid] <= time) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  function block(x: number, y: number, w: number, h: number, radius: number, fill: string | CanvasGradient) {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, radius)
    ctx.fill()
  }

  return (time: number) => {
    if (!width || !height) return
    ctx.clearRect(0, 0, width, height)
    active.clear()
    for (const key of keys) {
      if (key.black) {
        ctx.fillStyle = '#04031136'
        ctx.fillRect(key.center - key.width / 2, 0, key.width, strike)
      } else {
        ctx.fillStyle = key.pitch % 12 === 0 ? '#d3cbff29' : '#d3cbff0b'
        ctx.fillRect(key.center - unit / 2, 0, 1, strike)
      }
    }
    ctx.fillStyle = '#d3cbff13'
    for (let y = strike - (Math.ceil(time) - time) * speed; y > 0; y -= speed) {
      ctx.fillRect(0, y, width, 1)
    }

    for (let i = firstVisible(time); i < notes.length; i++) {
      const note = notes[i]
      const bottom = strike - (note.start - time) * speed
      if (bottom < 0) break
      if (note.end <= time) continue
      const key = keys[note.pitch - first]
      const color = hands[note.staff]
      if (time >= note.start) active.set(note.pitch, note)
      const w = Math.max(2, key.width * (key.black ? 0.9 : 0.72))
      const x = key.center - w / 2
      const top = Math.max(-8, strike - (note.end - time) * speed + 1.5)
      const h = Math.max(2, Math.min(strike + 6, bottom) - top)
      const radius = Math.min(5, w / 4)
      ctx.globalAlpha = 0.75 + note.velocity * 0.25
      block(x, top, w, h, radius, color.shade)
      if (w > 4 && h > 4) {
        block(x + 1, top + 1, w - 2, h - 2, radius, color.face)
        block(x + w * 0.15, top + 1, w * 0.7, 1, 0.5, color.light)
      }
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = '#0e0c18'
    ctx.fillRect(0, strike, width, keyHeight)
    for (const key of order) {
      const hit = active.get(key.pitch)
      const color = hit && hands[hit.staff]
      const h = keyHeight * (key.black ? 0.62 : 1)
      const gap = key.black ? 0 : Math.min(1.5, unit * 0.08)
      const x = key.center - (key.width - gap) / 2
      const w = key.width - gap
      const radius = Math.min(4, w * 0.18)
      block(x, strike, w, h, radius, color?.shade ?? (key.black ? '#080711' : '#9593a4'))
      block(x, strike, w, h - (hit ? 2 : 5), radius, color?.face ?? (key.black ? ebony : ivory))
      if (key.pitch % 12 === 0 && unit >= 12 && keyHeight >= 50) {
        ctx.font = '600 ' + Math.min(14, unit * 0.58) + 'px system-ui'
        ctx.textAlign = 'center'
        ctx.fillStyle = hit ? '#1d1730' : '#655f74'
        ctx.fillText('C' + (key.pitch / 12 - 1), key.center, height - keyHeight * 0.12)
      }
    }
    ctx.fillStyle = '#aa95de'
    ctx.fillRect(0, strike - 2, width, 2)
    for (const note of active.values()) {
      const { center, width: w } = keys[note.pitch - first]
      const color = hands[note.staff]
      const radius = Math.max(12, w * 1.65)
      const glow = ctx.createRadialGradient(center, strike, 0, center, strike, radius)
      glow.addColorStop(0, color.light)
      glow.addColorStop(0.32, color.face + '88')
      glow.addColorStop(1, color.face + '00')
      ctx.fillStyle = glow
      ctx.fillRect(center - radius, strike - radius, radius * 2, radius * 2)
      block(center - w / 2, strike - 3, w, 3, 1.5, '#ffffff')
    }
  }
}

export default function PianoRoll({ notes, position, playing, currentTime }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const draw = useRef<(time: number) => void>(undefined)
  const clock = useEffectEvent(() => (playing ? currentTime() : position))

  useLayoutEffect(() => {
    const el = canvas.current!
    const ctx = el.getContext('2d')
    if (!ctx) return
    function resize() {
      draw.current = renderer(el, ctx!, notes)
      draw.current(clock())
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()
    return () => {
      observer.disconnect()
      draw.current = undefined
    }
  }, [notes])

  useLayoutEffect(() => {
    if (!playing) return
    let frame = 0
    function render() {
      draw.current?.(clock())
      frame = requestAnimationFrame(render)
    }
    render()
    return () => cancelAnimationFrame(frame)
  }, [playing])

  useLayoutEffect(() => {
    if (!playing) draw.current?.(position)
  }, [playing, position])

  return (
    <div className={styles.roll}>
      <canvas
        ref={canvas}
        role="img"
        aria-label="Falling piano notes. Teal indicates the left hand and purple indicates the right hand."
      />
      <div className={styles.legend} aria-hidden="true">
        <span>Left hand</span>
        <span>Right hand</span>
      </div>
    </div>
  )
}

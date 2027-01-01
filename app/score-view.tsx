'use client'

import Link from 'next/link'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { scoreSeconds } from '@/lib/tempo'
import { measureMap, type Measure } from '@/lib/measures'
import type { PlaybackSource } from './player'
import {
  BookOpen,
  Download,
  Music2,
  ChevronLeft,
  Link2,
  Maximize,
  Minimize,
  Minus,
  Piano,
  Plus,
  Printer,
  Repeat,
  SkipBack,
} from 'lucide-react'
import type { Piece } from '@/lib/catalog'
import { readScore, sheetPreview, time, type Item } from '@/lib/library'
import { useShop } from './shop-context'
import { ScoreActions } from './dialogs'
import { Skeleton, SheetSkeleton } from './skeletons'
import PianoRoll, { type RollNote } from './piano-roll'
import { Difficulty } from './difficulty'
import styles from './score-view.module.css'

type Playback = {
  measures: Measure[][]
  active?: number
  play: (start: number) => void
}

export function Bars({ playback, page }: { playback: Playback; page: number }) {
  return playback.measures[page]?.map(({ bar, number, top, bottom, left, right, start }) => {
    const label = number === 0 ? 'Play pickup' : 'Play measure ' + number
    return (
      <button
        key={bar}
        className={styles.measure}
        title={label}
        aria-label={label}
        aria-current={bar === playback.active ? 'true' : undefined}
        style={{ left: left + '%', top: top + '%', width: right - left + '%', height: bottom - top + '%' }}
        onClick={() => playback.play(start)}
      />
    )
  })
}

export function Pages({
  piece,
  title,
  pdf,
  onReady,
  playback,
}: {
  piece?: Piece
  title: string
  pdf?: string
  onReady: (edition: { url: string; ratio: number }) => void
  playback: Playback
}) {
  const [targets, setTargets] = useState<HTMLDivElement[]>([])
  const pages = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    if (!pdf) return
    const root = pages.current!
    let canceled = false
    let task: import('pdfjs-dist').PDFDocumentLoadingTask | undefined
    async function render(pdf: string) {
      const pdfjs = await import('pdfjs-dist')
      if (canceled) return
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString()
      task = pdfjs.getDocument({ url: pdf })
      const doc = await task.promise
      let ratio = 1
      for (let n = 1; n <= doc.numPages && !canceled; n++) {
        const page = await doc.getPage(n)
        if (canceled) return
        const canvas = document.createElement('canvas')
        const viewport = page.getViewport({ scale: 1800 / page.getViewport({ scale: 1 }).width })
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        if (n === 1) ratio = canvas.width / canvas.height
        canvas.setAttribute('role', 'img')
        canvas.setAttribute('aria-label', title + ', page ' + n + ' of ' + doc.numPages)
        await page.render({ canvas, viewport }).promise
        if (canceled) return
        const target = document.createElement('div')
        target.className = styles.page
        target.append(canvas)
        root.append(target)
        setTargets((previous) => [...previous, target])
        setStatus('ready')
      }
      if (!canceled) onReady({ url: pdf, ratio })
    }
    render(pdf).catch(() => {
      if (!canceled) {
        root.replaceChildren()
        setStatus('failed')
      }
    })
    return () => {
      canceled = true
      root.replaceChildren()
      void task?.destroy()
    }
  }, [pdf, title, onReady])
  return (
    <>
      {piece && status !== 'ready' && (
        <div className={styles.page}>
          <img src={sheetPreview(piece)} alt={'Sheet music preview of ' + piece.title} />
          {!pdf && <Bars playback={playback} page={0} />}
        </div>
      )}
      {targets.map((target, i) => createPortal(<Bars playback={playback} page={i} />, target, String(i)))}
      <div ref={pages} className={styles.sheets} />
      {!pdf ? (
        <p>Score preview · Play up to 30 seconds. Buy the score to play it in full.</p>
      ) : status === 'loading' ? (
        <div role="status" aria-label="Loading score" aria-busy="true">
          <SheetSkeleton continuation />
        </div>
      ) : status === 'failed' ? (
        <p role="alert">The full score couldn’t load.</p>
      ) : null}
    </>
  )
}

export function ScoreView({ piece }: { piece: Piece }) {
  const { store, favorite, ready, signInToBuy } = useShop()
  const [printable, setPrintable] = useState<{ url: string; ratio: number }>()
  const [share, setShare] = useState('')
  const access = piece.price === 0 || store.owned.includes(piece.id)
  const a4 = '/api/scores/' + piece.id + '?format=pdf'
  const pdf = access ? a4 : (piece.freeLetterPdf ?? (piece.freePdf ? a4 : undefined))
  // A public engraving can still have a limited audio preview.
  const source: PlaybackSource = access ? 'full' : piece.freeLetterPdf ? 'letter' : 'excerpt'
  const edition = source === 'letter' ? 'letter' : pdf ? 'pages' : 'excerpt'
  const { pages, timeline } = useMemo(
    () => measureMap(piece.id, edition, source === 'excerpt'),
    [piece.id, edition, source],
  )
  const [minutes, seconds] = piece.duration.split(':').map(Number)
  async function copyLink() {
    const url = location.origin + '/scores/' + piece.id
    try {
      await navigator.clipboard.writeText(url)
      setShare('Link copied')
    } catch {
      setShare(url)
    }
  }

  return (
    <ScoreReader
      piece={piece}
      source={source}
      excerptOnly={!pdf}
      duration={source === 'excerpt' ? 30 : minutes * 60 + seconds}
      pages={pages}
      timeline={timeline}
      ratio={printable?.url === pdf ? printable?.ratio : undefined}
      renderPages={(playback) => (
        <Pages
          key={pdf}
          title={piece.title}
          piece={piece}
          pdf={pdf}
          onReady={setPrintable}
          playback={playback}
        />
      )}
    >
      {(midi, roll) => (
        <aside className={styles.details} aria-label="Score details">
          <Link href="/browse">
            <ChevronLeft size={16} /> Sheet Music
          </Link>
          <h1>{piece.title}</h1>
          <p>{piece.composer}</p>
          <div className={styles.instrument}>
            <Piano size={19} /> Piano solo <Difficulty level={piece.level} />
          </div>
          <dl>
            <div>
              <dt>Key</dt>
              <dd>{piece.key}</dd>
            </div>
            <div>
              <dt>Length</dt>
              <dd>{piece.duration}</dd>
            </div>
            <div>
              <dt>Pages</dt>
              <dd>{piece.pages}</dd>
            </div>
          </dl>
          <p className={styles.tip}>
            {roll
              ? access
                ? 'Follow the falling notes as they reach the keys.'
                : 'The piano roll previews the first 30 seconds.'
              : source === 'excerpt'
                ? 'Select a measure in the first 30 seconds to hear it on piano.'
                : 'Select a measure to hear it on piano.'}
          </p>
          <div className={styles.actions}>
            {favorite(piece)}
            <button className="btn secondary" onClick={copyLink}>
              <Link2 size={18} /> Share
            </button>
          </div>
          {share && <small role="status">{share}</small>}
          {pdf && (
            <button
              className="btn secondary full"
              disabled={pdf !== printable?.url}
              onClick={() => window.print()}
            >
              <Printer size={17} /> Print score
            </button>
          )}
          {!access && piece.freePdf && (
            <a className="btn primary full" href={a4} download>
              <Download size={17} /> Download free {piece.freeLetterPdf ? 'A4 ' : ''}PDF
            </a>
          )}
          {(access || !piece.freePdf) && (
            <div className={styles.files}>
              {ready || access ? (
                <ScoreActions item={piece} store={store} signIn={() => signInToBuy(piece)} />
              ) : (
                <div role="status" aria-label="Loading downloads" aria-busy="true">
                  <Skeleton height={44} />
                </div>
              )}
            </div>
          )}
          {!midi && piece.preview && (
            <small>
              {piece.preview.kind} · {piece.preview.credit}
            </small>
          )}
        </aside>
      )}
    </ScoreReader>
  )
}

function RollView({ piece, preview }: { piece: Item; preview: boolean }) {
  const { player } = useShop()
  const [notes, setNotes] = useState<RollNote[]>()
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const selected = player.current?.id === piece.id
  useEffect(() => {
    let live = true
    async function load() {
      const score = await readScore(piece, preview)
      const playing = 'score' in piece ? (await import('@/lib/engraving')).edition(score) : score
      const events = playing.notes
        .filter((n) => n.pitch >= 21 && n.pitch <= 108)
        .map(({ start, duration, pitch, velocity, staff }): RollNote => ({
          pitch,
          velocity,
          start: scoreSeconds(playing, start),
          end: scoreSeconds(playing, start + duration),
          staff: staff ?? (pitch < 60 ? 2 : 1),
        }))
        .sort((a, b) => a.start - b.start)
      if (!events.length) throw new Error('Empty score')
      if (live) setNotes(events)
    }
    load().catch(() => {
      if (live) setError(true)
    })
    return () => {
      live = false
    }
  }, [piece, preview, attempt])
  return (
    <div className={styles.rollStage}>
      {error ? (
        <div role="alert">
          Couldn’t load the piano roll.{' '}
          <button
            className="inline-link"
            onClick={() => {
              setError(false)
              setAttempt(attempt + 1)
            }}
          >
            Try again
          </button>
        </div>
      ) : notes ? (
        <PianoRoll
          notes={notes}
          position={selected ? player.position : 0}
          playing={selected && player.playing}
          currentTime={player.currentTime}
        />
      ) : (
        <div role="status" aria-label="Loading piano roll">
          <Skeleton width="176px" height={14} />
        </div>
      )}
    </div>
  )
}

export function ScoreReader({
  piece,
  source,
  excerptOnly = false,
  duration,
  pages,
  timeline,
  ratio,
  renderPages,
  children,
}: {
  piece?: Item
  source: PlaybackSource
  excerptOnly?: boolean
  duration: number
  pages: Measure[][]
  timeline: { bar: number; start: number }[]
  ratio?: number
  renderPages: (playback: Playback) => ReactNode
  children: (midi: boolean, roll: boolean) => ReactNode
}) {
  const { player } = useShop()
  const singleZoom = useState(100)
  const pairZoom = useState(100)
  const [paired, setPaired] = useState(false)
  const [singleExpanded, setSingleExpanded] = useState(false)
  const selected = !!piece && player.current?.id === piece.id
  const stage = useRef<HTMLDivElement>(null)
  const [midi, setMidi] = useState(true)
  const [roll, setRoll] = useState(false)
  const canPair = pages.length > 1
  const spread = canPair && paired
  const expanded = singleExpanded || spread
  const [zoom, setZoom] = spread ? pairZoom : singleZoom
  const anchor = useRef<{ page: HTMLElement; fraction: number } | null>(null)
  const togglePages = useCallback(() => {
    // Keep the same passage in view even when several rows become one.
    const container = stage.current
    if (container && container.scrollTop > 0) {
      const middle = container.getBoundingClientRect().top + container.clientHeight / 2
      for (const page of container.querySelectorAll<HTMLElement>('.' + styles.page)) {
        const rect = page.getBoundingClientRect()
        if (rect.bottom < middle) continue
        anchor.current = { page, fraction: Math.max(0, (middle - rect.top) / rect.height) }
        break
      }
    }
    setPaired((previous) => !previous)
  }, [])
  const exitFullScreen = useCallback(() => {
    if (spread) togglePages()
    setSingleExpanded(false)
  }, [spread, togglePages])
  useLayoutEffect(() => {
    const container = stage.current
    if (!container || !anchor.current) return
    const { page, fraction } = anchor.current
    anchor.current = null
    const rect = page.getBoundingClientRect()
    const view = container.getBoundingClientRect()
    container.scrollBy({
      top:
        rect.top -
        view.top +
        rect.height * (spread && zoom === 100 ? 0.5 : fraction) -
        container.clientHeight / 2,
      left: rect.left - view.left + (rect.width - container.clientWidth) / 2,
      behavior: 'instant',
    })
  }, [spread, zoom])
  // Letter editions have full listening tracks, but only the public 30-second
  // excerpt has note data until purchase. Never fetch the paid score for them.
  const playbackSource = !midi ? 'preview' : roll && source === 'letter' ? 'excerpt' : source
  const length =
    selected && player.length !== undefined
      ? player.length
      : playbackSource === 'excerpt' || !midi
        ? 30
        : duration
  function toggleRoll() {
    if (!piece) return
    if (!midi) {
      player.stop()
      setMidi(true)
    } else if (selected && source === 'letter') {
      const at = player.currentTime()
      void player.toggle(
        piece,
        roll ? 'letter' : 'excerpt',
        !roll && at >= 30 ? 0 : at,
        player.playing || player.loading,
      )
    }
    setRoll(!roll)
  }
  function playFrom(seconds: number) {
    if (piece) void player.toggle(piece, playbackSource, seconds)
  }
  const index = selected && midi ? timeline.findLastIndex((event) => event.start <= player.position) : -1
  const active = timeline[index]?.bar
  const next = timeline[index + 1]?.start
  const { syncAt } = player
  useEffect(() => {
    if (selected && midi && player.playing && next !== undefined) return syncAt(next)
  }, [selected, midi, player.playing, player.position, next, syncAt])
  useEffect(() => {
    const container = stage.current
    const current = container?.querySelector('[aria-current]')
    if (roll || !active || !container || !current) return
    const view = container.getBoundingClientRect()
    // When a full spread fits, follow the entire row instead of cropping its first system.
    const bar = (spread && zoom === 100 ? current.parentElement! : current).getBoundingClientRect()
    const vertical = bar.bottom > view.bottom - 8 || bar.top < view.top + 8
    const horizontal = bar.left < view.left || bar.right > view.right
    if (vertical || horizontal)
      container.scrollBy({
        top: vertical ? bar.top - view.top - (view.height - bar.height) / 2 : 0,
        left: horizontal ? bar.left - view.left - (view.width - bar.width) / 2 : 0,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
  }, [active, zoom, expanded, ratio, spread, roll])
  const playback: Playback = {
    measures: pages,
    active,
    play(start) {
      setMidi(true)
      if (piece) void player.toggle(piece, source, start)
    },
  }
  const [loop, setLoop] = useState(false)
  useEffect(() => {
    if (!expanded) return
    function exit(event: KeyboardEvent) {
      if (event.key === 'Escape') exitFullScreen()
    }
    document.addEventListener('keydown', exit)
    return () => document.removeEventListener('keydown', exit)
  }, [expanded, exitFullScreen])
  const { setLoop: updateLoop } = player
  useEffect(() => {
    if (!selected) return
    updateLoop(loop)
    return () => updateLoop(false)
  }, [selected, loop, updateLoop, playbackSource])

  return (
    <div className={styles.layout}>
      <section
        className={styles.reader}
        data-expanded={expanded}
        data-excerpt={excerptOnly && !roll}
        data-roll={roll}
        aria-label="Score viewer"
      >
        <div className={styles.toolbar}>
          {piece ? (
            <>
              <div className={styles.transport}>
                <button
                  aria-label="Restart preview"
                  onClick={() => player.seek(0)}
                  disabled={!selected || player.loading}
                >
                  <SkipBack size={18} fill="currentColor" />
                </button>
                {player.button(piece, playbackSource)}
                <button aria-label="Loop preview" aria-pressed={loop} onClick={() => setLoop(!loop)}>
                  <Repeat size={18} />
                </button>
                <span className={styles.time}>
                  <strong>{time(selected ? player.position : 0)}</strong> / {time(length)}
                </span>
                {'preview' in piece && piece.preview && (
                  <div className={styles.source} role="group" aria-label="Playback source">
                    {['MIDI', piece.preview.kind].map((label) => (
                      <button
                        key={label}
                        aria-pressed={midi === (label === 'MIDI')}
                        onClick={() => {
                          if (midi !== (label === 'MIDI')) {
                            player.stop()
                            setRoll(false)
                            setMidi(label === 'MIDI')
                          }
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                className={styles.rollToggle}
                onClick={toggleRoll}
                aria-label={roll ? 'Show sheet music' : 'Piano roll'}
                title={roll ? 'Show sheet music' : 'Show falling notes on the piano'}
              >
                {roll ? <Music2 size={18} /> : <Piano size={18} />}
                <span>{roll ? 'Sheet music' : 'Piano roll'}</span>
              </button>
            </>
          ) : (
            <span>
              {pages.length} {pages.length === 1 ? 'page' : 'pages'}
            </span>
          )}
          {!roll && (
            <div className={styles.zoom}>
              <button aria-label="Zoom out" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>
                <Minus size={18} />
              </button>
              <button aria-label="Reset zoom" onClick={() => setZoom(100)}>
                {zoom}%
              </button>
              <button aria-label="Zoom in" disabled={zoom >= 300} onClick={() => setZoom(zoom + 25)}>
                <Plus size={18} />
              </button>
            </div>
          )}
          {!roll && canPair && (
            <button
              className={styles.pair}
              aria-label="Two pages"
              aria-pressed={spread}
              disabled={!ratio}
              title={spread ? 'Show one page per row' : 'Show two pages in full screen'}
              onClick={togglePages}
            >
              <BookOpen size={18} />
              <span>Two pages</span>
            </button>
          )}
          <button
            aria-label={expanded ? 'Exit full screen' : 'Full screen'}
            onClick={expanded ? exitFullScreen : () => setSingleExpanded(true)}
          >
            {expanded ? <Minimize size={18} /> : <Maximize size={18} />}
          </button>
          {piece && (
            <input
              type="range"
              style={
                {
                  '--progress': (selected && length ? (100 * player.position) / length : 0) + '%',
                } as React.CSSProperties
              }
              min={0}
              max={length}
              step={0.1}
              value={selected ? player.position : 0}
              aria-label="Preview position"
              aria-valuetext={time(selected ? player.position : 0) + ' of ' + time(length)}
              onChange={(event) => playFrom(event.currentTarget.valueAsNumber)}
              onClick={(event) => {
                // Clicking the thumb at its current time doesn't fire a change event.
                if (!player.playing && !player.loading) playFrom(event.currentTarget.valueAsNumber)
              }}
            />
          )}
        </div>
        {roll && piece && <RollView key={source} piece={piece} preview={source !== 'full'} />}
        <div ref={stage} className={styles.stage} tabIndex={0} aria-label="Sheet music">
          <div
            className={styles.paper}
            data-spread={spread}
            style={{
              width: zoom + '%',
              maxWidth: spread && ratio ? 2 * ratio * zoom + 'cqh' : zoom * 9,
            }}
          >
            {renderPages(playback)}
          </div>
        </div>
      </section>
      {children(midi, roll)}
    </div>
  )
}

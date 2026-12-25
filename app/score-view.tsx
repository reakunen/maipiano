'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  Download,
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
import { sheetPreview, time } from '@/lib/library'
import { useShop } from './shop-context'
import { ScoreActions } from './dialogs'
import styles from './score-view.module.css'

function Pages({ piece, pdf, onReady }: { piece: Piece; pdf?: string; onReady: (url: string) => void }) {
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
      for (let n = 1; n <= doc.numPages && !canceled; n++) {
        const page = await doc.getPage(n)
        if (canceled) return
        const canvas = document.createElement('canvas')
        const viewport = page.getViewport({ scale: 1800 / page.getViewport({ scale: 1 }).width })
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        canvas.setAttribute('role', 'img')
        canvas.setAttribute('aria-label', piece.title + ', page ' + n + ' of ' + doc.numPages)
        await page.render({ canvas, viewport }).promise
        if (canceled) return
        root.append(canvas)
        setStatus('ready')
      }
      if (!canceled) onReady(pdf)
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
  }, [pdf, piece.title, onReady])
  return (
    <>
      {status !== 'ready' && <img src={sheetPreview(piece)} alt={'Sheet music preview of ' + piece.title} />}
      <div ref={pages} />
      {!pdf ? (
        <p>Score preview · The full score is available with purchase.</p>
      ) : status === 'loading' ? (
        <p role="status">Loading score…</p>
      ) : status === 'failed' ? (
        <p role="alert">Showing an excerpt. Download the PDF to read the full score.</p>
      ) : null}
    </>
  )
}

export function ScoreView({ piece }: { piece: Piece }) {
  const { store, favorite, player, ready, signInToBuy } = useShop()
  const [printable, setPrintable] = useState<string>()
  const [zoom, setZoom] = useState(100)
  const [expanded, setExpanded] = useState(false)
  const [share, setShare] = useState('')
  const access = piece.price === 0 || store.owned.includes(piece.id)
  const pdf = access ? '/api/scores/' + piece.id + '?format=pdf' : piece.freeLetterPdf
  const selected = player.current?.id === piece.id
  const length = selected ? player.length : 30
  const [loop, setLoop] = useState(false)
  useEffect(() => {
    if (!expanded) return
    function exit(event: KeyboardEvent) {
      if (event.key === 'Escape') setExpanded(false)
    }
    document.addEventListener('keydown', exit)
    return () => document.removeEventListener('keydown', exit)
  }, [expanded])
  const { setLoop: updateLoop } = player
  useEffect(() => {
    if (!selected) return
    updateLoop(loop)
    return () => updateLoop(false)
  }, [selected, loop, updateLoop])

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
    <div className={styles.layout}>
      <section
        className={styles.reader}
        data-expanded={expanded}
        data-excerpt={!pdf}
        aria-label="Score viewer"
      >
        <div className={styles.toolbar}>
          <button
            aria-label="Restart preview"
            onClick={() => player.seek(0)}
            disabled={!selected || player.loading}
          >
            <SkipBack size={18} fill="currentColor" />
          </button>
          {player.button(piece)}
          <button aria-label="Loop preview" aria-pressed={loop} onClick={() => setLoop(!loop)}>
            <Repeat size={18} />
          </button>
          <span className={styles.time}>
            {time(selected ? player.position : 0)} / {time(length)}
          </span>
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
          <button
            aria-label={expanded ? 'Exit full screen' : 'Full screen'}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Minimize size={18} /> : <Maximize size={18} />}
          </button>
          <input
            type="range"
            min={0}
            max={length}
            step={0.1}
            value={selected ? player.position : 0}
            aria-label="Preview position"
            disabled={!selected || player.loading}
            onChange={(event) => player.seek(Number(event.target.value))}
          />
        </div>
        <div className={styles.stage} tabIndex={0} aria-label="Sheet music">
          <div className={styles.paper} style={{ width: zoom + '%', maxWidth: zoom * 9 }}>
            <Pages key={pdf} piece={piece} pdf={pdf} onReady={setPrintable} />
          </div>
        </div>
      </section>
      <aside className={styles.details} aria-label="Score details">
        <Link href="/browse">
          <ChevronLeft size={16} /> Sheet Music
        </Link>
        <h1>{piece.title}</h1>
        <p>{piece.composer}</p>
        <div className={styles.instrument}>
          <Piano size={19} /> Piano solo <span>{piece.level}</span>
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
        <div className={styles.actions}>
          {favorite(piece, true)}
          <button className="btn secondary" onClick={copyLink}>
            <Link2 size={18} /> Share
          </button>
        </div>
        {share && <small role="status">{share}</small>}
        {piece.freeLetterPdf && (
          <a className="btn primary full" href={piece.freeLetterPdf} download>
            <Download size={17} /> Download free PDF · US Letter
          </a>
        )}
        {pdf && (
          <button className="btn secondary full" disabled={pdf !== printable} onClick={() => window.print()}>
            <Printer size={17} /> Print score
          </button>
        )}
        <div className={styles.files}>
          {ready || access ? (
            <ScoreActions item={piece} store={store} signIn={() => signInToBuy(piece)} />
          ) : (
            <p>Loading downloads…</p>
          )}
        </div>
        <small>
          {piece.recordingCredit
            ? 'Preview recording · ' + piece.recordingCredit
            : 'Score playback · Mutopia MIDI'}
        </small>
      </aside>
    </div>
  )
}

'use client'

import { useEffect, useEffectEvent, useMemo, useReducer, useRef, useState, type MouseEvent } from 'react'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FileMusic,
  FileUp,
  LoaderCircle,
  Minus,
  Plus,
  Redo2,
  Save,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { openPreview } from '@/lib/exports'
import { download, type Upload } from '@/lib/library'
import { savedReference } from '@/lib/reference'
import type { Score } from '@/lib/score'
import {
  editorCopy,
  editorHistory,
  pitchLabel,
  revise,
  startHistory,
  tick,
  type Note,
} from '@/lib/score-editor'
import { readMusicXML } from '@/lib/read-musicxml'
import { SheetSkeleton } from './skeletons'

type Props = {
  source?: Upload
  close: () => void
  save: (item: Upload) => void
}
const durations = [
  [0.125, '32nd'],
  [0.25, '16th'],
  [0.375, 'Dotted 16th'],
  [0.5, 'Eighth'],
  [0.75, 'Dotted eighth'],
  [1, 'Quarter'],
  [1.5, 'Dotted quarter'],
  [2, 'Half'],
  [3, 'Dotted half'],
  [4, 'Whole'],
] as const

export default function ScoreEditor({ source, close, save }: Props) {
  const [draft, setDraft] = useState(() => source && editorCopy(source.score))
  const [error, setError] = useState('')
  const dirty = useRef(false)
  function leave() {
    if (!dirty.current || window.confirm('Discard your unsaved edits?')) close()
  }
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current) event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])
  async function load(file?: File) {
    if (!file) return
    setError('')
    try {
      if (!file.size || file.size > 5 * 1024 * 1024) throw new Error('Choose a MusicXML file up to 5 MB.')
      setDraft(readMusicXML(await file.text(), file.name))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the score.')
    }
  }
  return (
    <section aria-labelledby="editor-title">
      {draft ? (
        <Workspace
          initial={draft}
          source={source}
          close={leave}
          save={save}
          setDirty={(value) => {
            dirty.current = value
          }}
        />
      ) : (
        <div className="editor-import wrap">
          <button className="editor-back" aria-label="Close editor" onClick={leave}>
            <ArrowLeft size={18} /> My Library
          </button>
          <h1 id="editor-title">MusicXML editor</h1>
          <p>Correct notes in a piano score, then save a copy or download the PDF or MusicXML.</p>
          <label className="drop">
            <FileMusic size={36} />
            <strong>Drop a MusicXML file here</strong>
            <small>.musicxml or .xml · Up to 5 MB</small>
            <span className="btn primary">
              <FileUp size={18} /> Choose a file
            </span>
            <input
              type="file"
              accept=".musicxml,.xml"
              aria-label="Open MusicXML file"
              onChange={(e) => {
                void load(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <p>
            Use a single piano part with one key and time signature. Tempo changes must start a measure.
            The editor rebuilds the notation without the original page layout, expression marks or pedal markings.
          </p>
          <p>Only open music you have permission to edit. The original file stays on this device.</p>
        </div>
      )}
    </section>
  )
}

function Workspace({
  initial,
  source,
  close,
  setDirty,
  save,
}: Props & { initial: Score; setDirty: (value: boolean) => void }) {
  const [{ current, pendingTitle, past, future }, dispatch] = useReducer(editorHistory, initial, startHistory)
  const { notes, selected, title } = current
  const note = notes[selected]
  const name = pendingTitle ?? title
  const setName = (value: string) => dispatch({ type: 'title', value })
  const finishTitleEdit = () => dispatch({ type: 'finishTitle' })
  const score = useMemo(
    () => ({ ...initial, notes, title: name.trim() || initial.title }),
    [initial, notes, name],
  )
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const canUndo = !busy && (pendingTitle !== undefined || past.length > 0)
  const canRedo = !busy && pendingTitle === undefined && future.length > 0
  const [zoom, setZoom] = useState(false)
  useEffect(() => {
    setZoom(window.matchMedia('(max-width: 740px)').matches)
  }, [])
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(0)
  const [rendering, setRendering] = useState(true)
  type Layout = Awaited<ReturnType<typeof openPreview>>
  const [engraving, setEngraving] = useState<{ score: Score; doc: Layout }>()
  const layout = engraving?.score === score ? engraving.doc : undefined
  const rendered = useRef<{ layout: Layout; page: number }>(null)
  const paper = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const bar = (score.beats * 4) / (score.denominator ?? 4)
  const measure =
    Math.floor(note.start / bar) + (score.pickup && notes[0].start > 0 && notes[0].start < bar ? 0 : 1)
  const pitch = pitchLabel(note.pitch, (score.fifths ?? 0) < 0)
  const changed = initial.notes !== notes || name !== initial.title
  useEffect(() => {
    setDirty(changed)
  }, [changed, setDirty])

  // Apply corrections to the event model. A fresh engraving recomputes beams,
  // accidental carry, ties, rest lengths and page breaks together.
  useEffect(() => {
    let current = true
    let release: (() => void) | undefined
    setRendering(true)
    setEngraving(undefined)
    const timer = window.setTimeout(async () => {
      try {
        const doc = await openPreview(score, true)
        if (!current) return doc.close()
        release = doc.close
        setPages(doc.pages)
        setEngraving({ score, doc })
      } catch {
        if (current) setError('Could not engrave these changes. Undo the last edit or try another file.')
      } finally {
        if (current) setRendering(false)
      }
    }, 100)
    return () => {
      current = false
      clearTimeout(timer)
      release?.()
    }
  }, [score])

  useEffect(() => {
    if (!layout || !paper.current || !viewport.current) return
    const number = layout.pageFor(selected)
    if (number > 0 && number !== page) {
      setPage(number)
      return
    }
    if (page > layout.pages) {
      setPage(layout.pages)
      return
    }
    const host = paper.current
    if (rendered.current?.layout !== layout || rendered.current.page !== page) {
      // The only markup rendered is Verovio's SVG generated from our validated
      // note data and XML-escaped title. Imported XML never enters the DOM.
      const svg = new DOMParser().parseFromString(layout.render(page), 'image/svg+xml')
      if (svg.documentElement.localName !== 'svg') {
        setError('Could not draw this page.')
        return
      }
      host.replaceChildren(document.importNode(svg.documentElement, true))
      rendered.current = { layout, page }
    }
    host.querySelectorAll('.chosen').forEach((node) => node.classList.remove('chosen'))
    const targets = host.querySelectorAll(`.note[id="mp-${selected}"], .note[id^="mp-${selected}-"]`)
    for (const target of targets) target.classList.add('chosen')
    const target = targets[0]?.querySelector('.notehead')
    if (target) {
      const box = target.getBoundingClientRect()
      const bounds = viewport.current.getBoundingClientRect()
      if (
        box.top < bounds.top + 12 ||
        box.bottom > bounds.bottom - 12 ||
        box.left < bounds.left + 12 ||
        box.right > bounds.right - 12
      )
        target.scrollIntoView({ block: 'center', inline: 'center' })
    }
  }, [layout, selected, page, zoom])

  function select(index: number) {
    if (index < 0 || index >= notes.length || !layout) return
    dispatch({ type: 'select', index })
    setError('')
  }
  function turn(direction: number) {
    if (!layout) return
    // Notes are chronological. Find the page boundary without asking
    // the WASM renderer about every note on a dense page.
    let low = direction > 0 ? selected + 1 : 0
    let high = direction > 0 ? notes.length : selected
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      const at = layout.pageFor(mid)
      if (at < page || (direction > 0 && at === page)) low = mid + 1
      else high = mid
    }
    select(direction > 0 ? low : low - 1)
  }
  function pick(event: MouseEvent) {
    if (!layout || !paper.current) return
    let distance = 22
    let closest: number | undefined
    for (const head of paper.current.querySelectorAll('.note[id^="mp-"] .notehead')) {
      const rect = head.getBoundingClientRect()
      const d = Math.hypot(
        rect.left + rect.width / 2 - event.clientX,
        rect.top + rect.height / 2 - event.clientY,
      )
      if (d < distance) {
        distance = d
        closest = Number(head.closest('.note')!.id.split('-')[1])
      }
    }
    if (closest !== undefined) select(closest)
  }
  function edit(change: Partial<Note> | null) {
    try {
      dispatch({ type: 'edit', revision: revise(score, selected, change) })
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to change this note.')
    }
  }
  function history(redo = false) {
    if (redo ? !canRedo : !canUndo) return
    dispatch({ type: redo ? 'redo' : 'undo' })
    setError('')
  }
  // Disabled buttons can drop focus to the body after a deletion or page turn.
  // Keep history reachable there and on the staff and duration selectors.
  const keydown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || busy) return
    const target = event.target
    if (!(target instanceof Element) || (target !== document.body && !target.closest('.workspace'))) return
    if (target.closest('input, textarea, [contenteditable]')) return
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase()
      if (key === 'z') history(event.shiftKey)
      else if (key === 'y' && event.ctrlKey && !event.shiftKey) history(true)
      else return
    } else if (event.shiftKey || target instanceof HTMLSelectElement) return
    else if (event.key === 'ArrowLeft') select(selected - 1)
    else if (event.key === 'ArrowRight') select(selected + 1)
    else if (event.key === 'ArrowUp') edit({ pitch: note.pitch + 1 })
    else if (event.key === 'ArrowDown') edit({ pitch: note.pitch - 1 })
    else if (event.key === 'Delete' || event.key === 'Backspace') edit(null)
    else return
    event.preventDefault()
  })
  useEffect(() => {
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [])
  function copy(): Upload {
    const detectedTempo = score.bpm < 50 ? score.bpm * 2 : score.bpm > 175 ? score.bpm / 2 : score.bpm
    return {
      id: crypto.randomUUID(),
      created: Date.now(),
      score,
      detectedTempo,
      reference: savedReference(source?.reference),
    }
  }
  async function exportFile(type: 'musicxml' | 'pdf') {
    setBusy(type)
    setError('')
    try {
      await download(copy(), type)
    } catch {
      setError('Could not download the score. Please try again.')
    } finally {
      setBusy('')
    }
  }
  const valid = !!name.trim() && !busy && !!layout
  return (
    <div className="workspace">
      <div className="editor-header">
        <button className="editor-back" aria-label="Close editor" onClick={close}>
          <ArrowLeft size={19} />
          <span>{source ? 'Back to score' : 'My Library'}</span>
        </button>
        <h1 id="editor-title">MusicXML editor</h1>
        {changed && <small role="status">Unsaved changes</small>}
        <div className="editor-actions">
          <button className="btn secondary" disabled={!valid} onClick={() => exportFile('pdf')}>
            {busy === 'pdf' ? <LoaderCircle className="spin" size={16} /> : <Download size={16} />}PDF
          </button>
          <button className="btn secondary" disabled={!valid} onClick={() => exportFile('musicxml')}>
            {busy === 'musicxml' ? <LoaderCircle className="spin" size={16} /> : <Download size={16} />}
            MusicXML
          </button>
          <button
            className="btn primary"
            disabled={!valid}
            onClick={() => {
              const item = copy()
              if (source && item.score.title === initial.title)
                item.score = { ...score, title: score.title.slice(0, 90) + ' (edited)' }
              save(item)
            }}
          >
            <Save size={16} />
            Save a copy
          </button>
        </div>
      </div>
      <div className="editor-stage">
        <div className="editor-music">
          <div className="editor-paging">
            <div>
              <button
                className="icon"
                title="Undo (Ctrl+Z or ⌘Z)"
                aria-label="Undo"
                aria-keyshortcuts="Control+z Meta+z"
                disabled={!canUndo}
                onClick={() => history()}
              >
                <Undo2 size={19} />
              </button>
              <button
                className="icon"
                title="Redo (Ctrl+Shift+Z or ⇧⌘Z)"
                aria-label="Redo"
                aria-keyshortcuts="Control+Shift+z Meta+Shift+z"
                disabled={!canRedo}
                onClick={() => history(true)}
              >
                <Redo2 size={19} />
              </button>
            </div>
            <div>
              <button
                className="icon"
                aria-label="Previous page"
                disabled={page <= 1 || !layout}
                onClick={() => turn(-1)}
              >
                <ChevronLeft size={17} />
              </button>
              <small>{pages ? `Page ${page} of ${pages}` : 'Preparing score…'}</small>
              <button
                className="icon"
                aria-label="Next page"
                disabled={page >= pages || !layout}
                onClick={() => turn(1)}
              >
                <ChevronRight size={17} />
              </button>
            </div>
            <button
              className="editor-zoom"
              aria-label={zoom ? 'Fit width' : 'Zoom in'}
              onClick={() => setZoom(!zoom)}
            >
              {zoom ? <ZoomOut size={18} /> : <ZoomIn size={18} />}
              <span>{zoom ? 'Fit width' : 'Zoom in'}</span>
            </button>
          </div>
          <div
            className="editor-scroll"
            ref={viewport}
            tabIndex={0}
            role="group"
            aria-label="Piano score. Select a note or use arrow keys."
            aria-busy={rendering}
          >
            {!pages && rendering && <SheetSkeleton full />}
            <div className={'editor-page' + (zoom ? ' enlarged' : '')} ref={paper} onClick={pick} />
          </div>
        </div>
        <aside className="inspector" aria-label="Score and note settings">
          <label className="name-field">
            Score title
            <input
              value={name}
              maxLength={100}
              required
              onChange={(e) => setName(e.target.value)}
              onBlur={finishTitleEdit}
            />
          </label>
          <p className="editor-copy">
            Save a copy to My Library to keep your edits. Your original stays unchanged.
          </p>
          <div className="note-index">
            <button
              className="icon"
              aria-label="Previous note"
              disabled={!selected || !layout}
              onClick={() => select(selected - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            <strong aria-live="polite">
              Note {selected + 1} of {notes.length}
            </strong>
            <button
              className="icon"
              aria-label="Next note"
              disabled={selected === notes.length - 1 || !layout}
              onClick={() => select(selected + 1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
          <small>
            {measure === 0 ? 'Pickup' : 'Measure ' + measure} · Beat{' '}
            {Number((1 + ((note.start % bar) * (score.denominator ?? 4)) / 4).toFixed(3))}
          </small>
          <div className="edit-fields">
            <div>
              Pitch
              <div className="stepper">
                <button
                  className="icon"
                  aria-label="Lower a semitone"
                  onClick={() => edit({ pitch: note.pitch - 1 })}
                >
                  <Minus size={15} />
                </button>
                <output aria-label="Pitch">{pitch}</output>
                <button
                  className="icon"
                  aria-label="Raise a semitone"
                  onClick={() => edit({ pitch: note.pitch + 1 })}
                >
                  <Plus size={15} />
                </button>
              </div>
            </div>
            <label>
              Duration
              <select
                aria-label="Duration"
                value={note.duration}
                onChange={(e) => edit({ duration: Number(e.target.value) })}
              >
                {!durations.some(([value]) => value === note.duration) && (
                  <option value={note.duration}>{Number(note.duration.toFixed(3))} beats</option>
                )}
                {durations.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Staff
              <select
                aria-label="Staff"
                value={note.staff ?? 0}
                onChange={(e) => edit({ staff: Number(e.target.value) as 1 | 2 })}
              >
                {!note.staff && <option value={0}>Automatic</option>}
                <option value={1}>Treble</option>
                <option value={2}>Bass</option>
              </select>
            </label>
            <div>
              Timing
              <div className="stepper">
                <button
                  className="icon"
                  aria-label="Move earlier by a 32nd note"
                  disabled={note.start < tick}
                  onClick={() => edit({ start: note.start - tick })}
                >
                  <ChevronLeft size={16} />
                </button>
                <span>1/32</span>
                <button
                  className="icon"
                  aria-label="Move later by a 32nd note"
                  onClick={() => edit({ start: note.start + tick })}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </div>
          <button className="remove-note" disabled={notes.length === 1} onClick={() => edit(null)}>
            <Trash2 size={15} />
            Remove note
          </button>
          <div className="editor-hint">
            <h2>Keyboard shortcuts</h2>
            <p>
              Previous / next note <kbd>←</kbd>
              <kbd>→</kbd>
            </p>
            <p>
              Raise / lower pitch <kbd>↑</kbd>
              <kbd>↓</kbd>
            </p>
            <p>
              Undo <kbd>Ctrl / ⌘</kbd>
              <kbd>Z</kbd>
            </p>
            <p>
              Redo <kbd>Ctrl / ⌘</kbd>
              <kbd>Shift</kbd>
              <kbd>Z</kbd>
            </p>
          </div>
        </aside>
      </div>
      {error && (
        <div className="editor-error" role="alert">
          {error}
        </div>
      )}
    </div>
  )
}

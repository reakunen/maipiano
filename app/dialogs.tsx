import { useMemo, useState, useRef, useEffect, type ReactNode } from 'react'
import {
  X,
  Link2,
  SlidersHorizontal,
  PencilLine,
  Music2,
  Sparkles,
  Download,
  LockKeyhole,
  FileMusic,
  FileText,
  LoaderCircle,
  Headphones,
  ArrowUpRight,
  Trash2,
  Check,
  CloudUpload,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Converter } from './converter'
import { referenceURL } from '@/lib/reference'
import { playingLevels, type PlayingLevel } from '@/lib/score'
import { arrangeScore } from '@/lib/arrangement'
import { catalog } from '@/lib/catalog'
import {
  pendingReview,
  type Item,
  changeLibrary,
  type Store,
  type Upload as Recording,
  price,
  title,
  download,
  artwork,
  readScore,
} from '@/lib/library'
import { checkTranscription, clearDraft, storeDraft, type Draft } from '@/lib/transcription-checkout'
import { transcriptionPrice } from '@/lib/transcription-price'
import offer from './transcription-offer.module.css'
import { preflightAudio, transcribe, type SampleSettings } from '@/lib/transcribe'
import { applyNotation, encodePCM, meters, reviewRecording } from '@/lib/notation'

export function Modal({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-heading"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal-content">
        <button className="icon close" aria-label="Close window" onClick={close}>
          <X size={21} />
        </button>
        {children}
      </div>
    </dialog>
  )
}

export function UploadForm({
  converter,
  draft,
  signIn,
  existing,
  complete,
  owner,
  audioReview,
  queuedReview,
  notify,
}: {
  converter?: boolean
  draft?: Draft
  signIn: (file?: File, reference?: string) => void
  existing: (item: Recording) => void
  complete: (item: Recording, file?: File, reviewPCM?: ArrayBuffer) => void
  owner?: string
  audioReview?: boolean
  queuedReview?: boolean
  notify: (message: string) => void
}) {
  const [quote, setQuote] = useState<string>()
  const [checking, setChecking] = useState(false)
  const [converting, setConverting] = useState(!!converter)
  const [level, setLevel] = useState<PlayingLevel | undefined>(draft?.level)
  const [review, setReview] = useState(!!draft?.review && !!audioReview)
  const [reviewing, setReviewing] = useState(false)
  const [backup, setBackup] = useState(!!draft?.backup)
  const [file, setFile] = useState<File | undefined>(draft?.file)
  const [loadingSample, setLoadingSample] = useState(false)
  const [sample, setSample] = useState<SampleSettings | undefined>(draft?.sample)
  const sampleRequest = useRef(0)
  const [drag, setDrag] = useState(false)
  const [link, setLink] = useState(draft?.reference ?? '')
  const [showLink, setShowLink] = useState(!!draft?.reference)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<number>()
  const input = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      sampleRequest.current++
      abort.current?.abort()
    },
    [],
  )
  async function loadSample() {
    const request = ++sampleRequest.current
    setLoadingSample(true)
    setError('')
    try {
      const piece = catalog.find((p) => p.id === 'fur-elise')!
      const [score, { previewAudio }] = await Promise.all([readScore(piece, true), import('@/lib/exports')])
      if (request !== sampleRequest.current) return
      const audio = await previewAudio(score)
      if (request === sampleRequest.current) {
        choose(new File([audio], 'Für Elise (excerpt).mp3', { type: audio.type }))
        const { composer, bpm, beats, denominator } = score
        setSample({
          composer,
          bpm,
          beats,
          denominator,
          fifths: score.fifths,
          pickupOffset: score.notes[0].start,
        })
      }
    } catch {
      if (request === sampleRequest.current)
        setError('Could not load the sample. Choose a recording or try again.')
    } finally {
      if (request === sampleRequest.current) setLoadingSample(false)
    }
  }
  function choose(f?: File) {
    if (!f) return
    sampleRequest.current++
    setLoadingSample(false)
    setSample(undefined)
    if (file) {
      setLevel(undefined)
      setReview(false)
      setBackup(false)
    }
    setFile(undefined)
    if (!f.size || !/\.(wav|mp3|m4a)$/i.test(f.name))
      return setError('Choose a non-empty MP3, WAV or M4A file.')
    if (f.size > 30 * 1024 * 1024) return setError('Choose a file under 30 MB.')
    setFile(f)
    setError('')
  }
  async function run() {
    if (!owner) return signIn()
    if (!file || !level || checking) return
    const reference = showLink ? link.trim() : ''
    if (reference && !referenceURL(reference))
      return setError('Enter a valid HTTPS link to Spotify or YouTube.')
    setError('')
    const controller = new AbortController()
    abort.current = controller
    setChecking(true)
    try {
      const digest = quote ?? (await preflightAudio(file))
      controller.signal.throwIfAborted()
      const grant = await checkTranscription(owner, digest, !!quote, controller.signal)
      if ('paymentRequired' in grant) {
        setQuote(digest)
        return
      }
      if ('url' in grant) {
        try {
          await storeDraft(owner, { file, level, review, backup, reference, sample, digest })
        } catch {
          throw new Error('Allow browser storage to keep your recording during checkout.')
        }
        if (controller.signal.aborted) {
          await clearDraft()
          return
        }
        location.assign(grant.url)
        return
      }
      if (grant.existing) {
        const result = await fetch('/api/library?id=' + grant.id, {
          headers: { 'x-piano-user': owner },
          signal: controller.signal,
        })
        if (!result.ok) throw new Error('Could not open the existing score. Refresh your library.')
        existing(await result.json())
        notify('Already in your library. Use Adjust to change the level.')
        return
      }
      setQuote(undefined)
      setProgress(0)
      const reviewOwner = review && audioReview ? owner : undefined
      let pcm: ArrayBuffer | undefined
      const local = await transcribe(
        file,
        grant.id,
        (value) => setProgress(reviewOwner ? value * 0.85 : value),
        controller.signal,
        {
          sample,
          level,
          capture: reviewOwner
            ? (samples) => {
                pcm = encodePCM(samples)
              }
            : undefined,
        },
      )
      controller.signal.throwIfAborted()
      let score = local
      let reviewStatus: Recording['review']
      if (pcm && reviewOwner && !queuedReview) {
        setReviewing(true)
        try {
          score = await reviewRecording(local, pcm, reviewOwner, grant.id, controller.signal)
          reviewStatus = 'applied'
          if (!controller.signal.aborted) notify('OpenAI reviewed the meter, tempo and key.')
        } catch {
          controller.signal.throwIfAborted()
          reviewStatus = 'unavailable'
          notify('OpenAI review unavailable. Your local score is ready.')
        }
      }
      if (!controller.signal.aborted)
        complete(
          {
            id: grant.id,
            created: Date.now(),
            score,
            review: reviewStatus,
            detectedTempo: local.bpm,
            reference: referenceURL(reference),
          },
          backup ? file : undefined,
          queuedReview ? pcm : undefined,
        )
    } catch (e) {
      setReviewing(false)
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Unable to read this file.')
      setProgress(undefined)
    } finally {
      setChecking(false)
    }
  }
  if (converting)
    return (
      <Converter
        initialLink={showLink ? link : ''}
        onUse={(mp3, reference) => {
          if (!owner) return signIn(mp3, reference)
          if (mp3) choose(mp3)
          setShowLink(!!reference)
          setLink(reference ?? '')
          setConverting(false)
        }}
      />
    )
  if (quote && file && level)
    return (
      <>
        <div className="eyebrow">
          <LockKeyhole size={16} /> Secure checkout
        </div>
        <h2 id="dialog-heading">Your piano score</h2>
        <p className={offer.file}>
          {file.name} · {level}
        </p>
        <div className={offer.summary}>
          <div>
            <strong>One transcription</strong>
            <strong>{transcriptionPrice}</strong>
          </div>
          <ul>
            <li>
              <Check size={16} /> Printable PDF and editable MusicXML
            </li>
            <li>
              <Check size={16} /> Piano MP3 saved with your score
            </li>
            <li>
              <Check size={16} /> All three levels and free retries for this file
            </li>
          </ul>
        </div>
        <p className="note">
          One payment in USD. Your file stays in this browser during Stripe checkout. Return here to start
          transcription.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary full" disabled={checking} onClick={run}>
          {checking ? <LoaderCircle className="spin" size={18} /> : <LockKeyhole size={18} />}
          Pay {transcriptionPrice} with Stripe
        </button>
        <button
          className={offer.back}
          disabled={checking}
          onClick={() => {
            setQuote(undefined)
            setError('')
          }}
        >
          Back to upload
        </button>
      </>
    )
  if (checking)
    return (
      <div className="processing" role="status">
        <LoaderCircle className="spin" size={35} />
        <h2 id="dialog-heading">Checking your recording…</h2>
        <p>{file?.name}</p>
      </div>
    )
  if (progress !== undefined)
    return (
      <div className="processing">
        <LoaderCircle className="spin" size={42} />
        <h2 id="dialog-heading">
          {reviewing
            ? 'Checking rhythm and key…'
            : progress < 0.08
              ? 'Reading audio…'
              : progress < 0.95
                ? 'Finding notes…'
                : 'Preparing your score…'}
        </h2>
        <p>{file?.name}</p>
        <progress value={reviewing ? undefined : progress} max={1} />
        <p aria-live="polite">
          {reviewing ? 'OpenAI review' : Math.round(progress * 100) + '%'} · Keep this window open
        </p>
        <button className="btn secondary" onClick={() => abort.current?.abort()}>
          Cancel transcription
        </button>
      </div>
    )
  return (
    <>
      <h2 id="dialog-heading">Upload audio</h2>
      {draft?.confirmed && file === draft.file ? (
        <p role="status">Payment confirmed. Choose Create sheet music to start.</p>
      ) : (
        <p>Use a clear solo piano recording. {transcriptionPrice} per file, all levels included.</p>
      )}
      <input
        ref={input}
        hidden
        type="file"
        accept=".wav,.mp3,.m4a"
        onChange={(e) => {
          choose(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <button
        className={'drop ' + (drag ? 'over' : '')}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          choose(e.dataTransfer.files[0])
        }}
      >
        {file ? <FileMusic size={36} /> : <CloudUpload size={36} />}
        <strong>{file ? file.name : 'Choose a file or drop it here'}</strong>
        <small>
          {file
            ? (file.size / 1048576).toFixed(2) + ' MB · Click to change'
            : 'MP3, WAV or M4A · Up to 30 MB and 5 minutes'}
        </small>
      </button>
      {file && (
        <fieldset className="playing-level">
          <legend>Which version would you like to play?</legend>
          <div>
            {playingLevels.map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name="playing-level"
                  value={option}
                  checked={level === option}
                  onChange={() => setLevel(option)}
                />
                <span>{option}</span>
              </label>
            ))}
          </div>
          <small aria-live="polite">
            {level === 'Beginner'
              ? 'Easy melody with a lighter bass line.'
              : level === 'Intermediate'
                ? 'More rhythmic detail and smaller chords.'
                : level === 'Advanced'
                  ? 'All detected notes and chords.'
                  : 'Choose a level. You can change it later.'}
          </small>
        </fieldset>
      )}
      {sample && (
        <small className="sample-credit">
          The sample uses the catalog’s {sample.beats}/{sample.denominator ?? 4} meter and {sample.bpm} BPM.
          MaiPiano detects the notes from audio.
        </small>
      )}
      {!file && (
        <button className="inline-link try-sample" disabled={loadingSample} onClick={loadSample}>
          {loadingSample ? <LoaderCircle size={16} className="spin" /> : <Music2 size={16} />}
          {loadingSample ? 'Preparing sample…' : 'Try a 30-second sample of Für Elise'}
        </button>
      )}
      <button
        className="inline-link"
        aria-expanded={showLink}
        onClick={() => {
          setShowLink(!showLink)
          setError('')
        }}
      >
        <Link2 size={16} />
        {showLink ? 'Remove reference link' : 'Add a Spotify or YouTube reference'}
      </button>
      {showLink && (
        <div className="ref">
          <input
            type="url"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="Paste a Spotify or YouTube link"
            aria-label="Reference link"
          />
          <small>
            {link.trim() && !referenceURL(link.trim())
              ? 'Enter a valid HTTPS link to Spotify or YouTube.'
              : file
                ? 'The link is saved with your score. Only the uploaded file is transcribed.'
                : 'Add your own recording above. The link is saved as a reference.'}
          </small>
        </div>
      )}
      {!file && (
        <button className="inline-link use-mp3" disabled={loadingSample} onClick={() => setConverting(true)}>
          <Headphones size={16} />
          Convert a file to MP3
        </button>
      )}
      {audioReview && (
        <label className="archive">
          <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} />
          Send audio to OpenAI to review meter, tempo and key
        </label>
      )}
      {owner && (
        <label className="archive">
          <input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} />
          Save original audio in my private library
        </label>
      )}
      <p className="note">
        <LockKeyhole size={16} />
        {review && queuedReview
          ? 'A temporary audio copy goes to private storage for background review. '
          : ''}
        {backup
          ? 'Your score, playback and original audio will sync to your library.'
          : 'Your score and piano playback will sync to your library. Your original recording won’t be archived.'}{' '}
        Only upload music you have permission to transcribe.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button
        className="btn primary full"
        disabled={!file || !level || !!(showLink && link.trim() && !referenceURL(link.trim()))}
        onClick={run}
      >
        <Sparkles size={18} />
        Create sheet music
      </button>
    </>
  )
}

function Preview({ item }: { item: Recording }) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(false)
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof import('@/lib/exports').openPreview>>>()
  const viewport = useRef<HTMLDivElement>(null)

  // Lay out a score once. Render only the page being read and free the WASM
  // toolkit when the dialog is closed or the score changes.
  useEffect(() => {
    let cancelled = false
    let release: (() => void) | undefined
    setPage(1)
    setPreview(undefined)
    setSrc('')
    setFailed(false)
    import('@/lib/exports')
      .then(async ({ openPreview }) => {
        if (cancelled) return
        const doc = await openPreview(item.score)
        if (cancelled) return doc.close()
        release = doc.close
        setPreview(doc)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      release?.()
    }
  }, [item.score])

  useEffect(() => {
    if (!preview) return
    try {
      const svg = preview.render(page)
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
      setSrc(url)
      viewport.current?.scrollTo(0, 0)
      return () => URL.revokeObjectURL(url)
    } catch {
      setFailed(true)
    }
  }, [page, preview])

  return (
    <div className="score-reader">
      {preview && !failed && (
        <div className="reader-tools">
          {preview.pages > 1 && (
            <button
              className="icon"
              aria-label="Previous page"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={17} />
            </button>
          )}
          <small aria-live="polite">
            Page {page} of {preview.pages}
          </small>
          {preview.pages > 1 && (
            <button
              className="icon"
              aria-label="Next page"
              disabled={page === preview.pages}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={17} />
            </button>
          )}
          <button
            className="inline-link"
            onClick={() => {
              setZoom(!zoom)
              viewport.current?.scrollTo(0, 0)
            }}
          >
            {zoom ? <ZoomOut size={16} /> : <ZoomIn size={16} />}
            {zoom ? 'Fit width' : 'Zoom in'}
          </button>
        </div>
      )}
      <div
        ref={viewport}
        className={zoom ? 'preview zoomed' : 'preview'}
        tabIndex={0}
        aria-label="Score preview"
      >
        {failed ? (
          'Score preview unavailable'
        ) : src ? (
          <img alt={'Sheet music preview of ' + title(item) + ', page ' + page} src={src} />
        ) : (
          <LoaderCircle className="spin" />
        )}
      </div>
    </div>
  )
}

function Adjust({
  item,
  finish,
  cancel,
}: {
  item: Recording
  finish: (edited: Recording) => void
  cancel: () => void
}) {
  const { score } = item
  const detectedTempo = item.detectedTempo ?? score.bpm
  const [level, setLevel] = useState<PlayingLevel>(score.level ?? 'Advanced')
  const [name, setName] = useState(score.title)
  const [bpm, setBpm] = useState(score.bpm)
  const [meter, setMeter] = useState(score.beats + '/' + (score.denominator ?? 4))
  const [fifths, setFifths] = useState(score.fifths ?? 0)
  function apply() {
    finish({
      ...item,
      detectedTempo,
      score: {
        ...applyNotation(score, bpm, meter, fifths),
        title: name.trim(),
        level,
      },
    })
  }
  return (
    <form
      className="adjust"
      onSubmit={(event) => {
        event.preventDefault()
        apply()
      }}
    >
      <h2 id="dialog-heading">Score settings</h2>
      <label>
        Score title
        <input value={name} maxLength={100} required onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Playing level
        <select value={level} onChange={(e) => setLevel(e.target.value as PlayingLevel)}>
          {playingLevels.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      </label>
      <label>
        Time signature
        <select value={meter} onChange={(e) => setMeter(e.target.value)}>
          {meters.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      <label>
        Key signature
        <select value={fifths} onChange={(e) => setFifths(Number(e.target.value))}>
          {Array.from({ length: 15 }, (_, i) => i - 7).map((n) => (
            <option key={n} value={n}>
              {n === 0 ? 'No sharps or flats' : Math.abs(n) + (n < 0 ? ' ♭' : ' ♯')}
            </option>
          ))}
        </select>
      </label>
      <label>
        Quarter notes per minute
        <select value={bpm} onChange={(e) => setBpm(Number(e.target.value))}>
          <option value={detectedTempo / 2}>{detectedTempo / 2} BPM · Half time</option>
          <option value={detectedTempo}>{detectedTempo} BPM · Detected</option>
          <option value={detectedTempo * 2}>{detectedTempo * 2} BPM · Double time</option>
        </select>
      </label>
      <small>Changes how notes are grouped on the page. Playback speed stays the same.</small>
      <div className="actions">
        <button type="button" className="btn secondary" onClick={cancel}>
          Cancel
        </button>
        <button className="btn primary full" disabled={!name.trim()}>
          Save changes
        </button>
      </div>
    </form>
  )
}

export function Details({
  item,
  store,
  play,
  favorite,
  onDelete,
  edit,
  onUpdate,
  syncing,
  retry,
  fresh,
  signIn,
}: {
  item: Item
  store: Store
  play: ReactNode
  favorite?: ReactNode
  onDelete: (item: Recording) => void
  edit: (item: Recording) => void
  onUpdate: (i: Recording) => void
  syncing: boolean
  retry?: () => void
  fresh: boolean
  signIn: () => void
}) {
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [editing, setEditing] = useState(false)
  const personal = 'score' in item
  const score = personal ? item.score : undefined
  const noteCount = useMemo(() => score && arrangeScore(score).notes.length, [score])
  if (personal && editing)
    return (
      <Adjust
        item={item}
        finish={(edited) => {
          onUpdate(edited)
          setEditing(false)
        }}
        cancel={() => setEditing(false)}
      />
    )
  const access = personal || !item.price || store.owned.includes(item.id)
  async function action(type: 'buy' | 'pdf' | 'musicxml' | 'mp3') {
    setWorking(type)
    setError('')
    try {
      if (type === 'buy') {
        const response = await fetch('/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: item.id, userId: store.user?.id }),
        })
        const result = await response.json()
        if (!response.ok || !result.url) throw new Error(result.error || 'Could not start checkout.')
        location.assign(result.url)
        return
      }
      await download(item, type)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.')
    }
    setWorking('')
  }
  return (
    <>
      <div className="eyebrow">
        {fresh ? (
          <>
            <Check size={17} />
            Your score is ready
          </>
        ) : personal ? (
          <>
            <Sparkles size={16} />
            Transcription
          </>
        ) : (
          <>
            <FileMusic size={16} />
            Piano solo
          </>
        )}
      </div>
      <div className="summary">
        <img src={artwork(item)} alt="" />
        <div>
          <h2 id="dialog-heading">{title(item)}</h2>
          <p>
            {personal
              ? (item.score.level ? item.score.level + ' · ' : '') +
                item.score.bpm +
                ' BPM · ' +
                noteCount +
                ' notes'
              : item.composer}
          </p>
        </div>
        {personal ? (
          <button
            className="icon heart"
            disabled={!!working || syncing}
            aria-label="Adjust score"
            title="Adjust score"
            onClick={() => setEditing(true)}
          >
            <SlidersHorizontal size={18} />
          </button>
        ) : (
          favorite
        )}
      </div>
      <div className="info">
        {play}
        {personal ? (
          <small>
            {item.review === 'queued'
              ? 'Review queued'
              : item.review === 'processing'
                ? 'Review in progress'
                : item.review === 'applied'
                  ? 'OpenAI reviewed'
                  : item.review === 'unavailable'
                    ? 'Local only · Review unavailable'
                    : 'Local estimate'}{' '}
            · {item.score.beats}/{item.score.denominator ?? 4} time
          </small>
        ) : (
          <small>
            {item.level} · {item.key} · {item.pages} {item.pages === 1 ? 'page' : 'pages'}
          </small>
        )}
      </div>
      {personal && pendingReview(item.review) && (
        <small role="status">
          You can close this tab. My Library will update when the review finishes. Saving edits keeps your
          version.
        </small>
      )}
      {personal && item.reference && referenceURL(item.reference) && (
        <a className="inline-link source" target="_blank" rel="noreferrer" href={item.reference}>
          Open reference <ArrowUpRight size={16} />
        </a>
      )}
      {personal ? (
        <>
          <Preview item={item} />
          <button className="btn secondary full edit-score" disabled={!!working} onClick={() => edit(item)}>
            <PencilLine size={17} />
            Edit MusicXML
          </button>
        </>
      ) : (
        <>
          <div className="preview">
            <img src={'/sheet-music/' + item.id + '.webp'} alt={'Sheet music preview of ' + item.title} />
          </div>
          {item.freeLetterPdf && (
            <a className="btn secondary full" href={item.freeLetterPdf} download>
              <Download size={17} /> Download free PDF · US Letter
            </a>
          )}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {access ? (
        <>
          <h3>{!personal && item.freeLetterPdf ? 'A4 score and digital files' : 'Download files'}</h3>
          <div className="downloads">
            {(['pdf', 'musicxml', 'mp3'] as const).map((f, i) => (
              <button
                className={personal && f === 'pdf' ? 'btn primary' : 'btn secondary'}
                key={f}
                onClick={() => action(f)}
                disabled={!!working}
              >
                {working === f ? <LoaderCircle className="spin" size={18} /> : <Download size={17} />}
                {['PDF', 'MusicXML', 'MP3'][i]}
              </button>
            ))}
          </div>
          {personal && item.owner && item.audioExt && (
            <button
              className="inline-link original"
              disabled={!!working}
              onClick={async () => {
                setWorking('audio')
                try {
                  const { url } = await changeLibrary(item.owner!, {
                    action: 'download',
                    id: item.id,
                  })
                  location.assign(url)
                } catch {
                  setError('Could not load your original recording.')
                }
                setWorking('')
              }}
            >
              <Download size={16} />
              Original recording · {item.audioExt.toUpperCase()}
            </button>
          )}
          {personal && syncing && <small className="caption">Saving to your account…</small>}
          {personal && retry && (
            <button className="inline-link original" onClick={retry}>
              Sync incomplete · Retry
            </button>
          )}
          {personal && !syncing && (
            <div className="manage">
              {deleting ? (
                <>
                  {item.audioExt ? 'Delete score and audio?' : 'Delete this score?'}{' '}
                  <button onClick={() => setDeleting(false)}>Cancel</button>
                  <button className="danger" onClick={() => onDelete(item)}>
                    Delete
                  </button>
                </>
              ) : (
                <button onClick={() => setDeleting(true)}>
                  <Trash2 size={14} />
                  Delete transcription
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <p className="bundle">
            <FileText size={16} />
            A4 PDF &amp; MusicXML <Headphones size={16} />
            Piano MP3
          </p>
          {store.mode === 'stripe' && !store.user ? (
            <button className="btn primary full" onClick={signIn}>
              Sign in to buy · {price(item)}
            </button>
          ) : (
            <button
              disabled={!!working || store.mode === 'disabled'}
              className="btn primary full"
              onClick={() => action('buy')}
            >
              {working ? (
                <LoaderCircle className="spin" />
              ) : store.mode === 'disabled' ? (
                'Checkout unavailable'
              ) : (
                (store.mode === 'demo' ? 'Demo checkout' : 'Buy sheet music') + ' · ' + price(item)
              )}
            </button>
          )}
          <small className="caption">
            {store.mode === 'demo'
              ? 'No charge. Demo purchases are saved in this browser.'
              : store.mode === 'disabled'
                ? 'Paid downloads are currently unavailable.'
                : 'Secure checkout by Stripe. Purchases sync to your account.'}
          </small>
        </>
      )}
    </>
  )
}

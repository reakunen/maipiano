import { useMemo, useState, useRef, useEffect, type ReactNode } from 'react'
import {
  X,
  Link2,
  PencilLine,
  Music2,
  Sparkles,
  Download,
  LockKeyhole,
  FileMusic,
  ArrowLeftRight,
  FileText,
  LoaderCircle,
  Headphones,
  ArrowUpRight,
  Trash2,
  Check,
  CloudUpload,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { SheetSkeleton, WaveformSkeleton } from './skeletons'
import { Converter } from './converter'
import { referenceURL } from '@/lib/reference'
import {
  playingLevels,
  type PlayingLevel,
  pianoStyles,
  pianoStyleGuide,
  scoreLayouts,
  type PianoStyle,
  type ScoreLayout,
} from '@/lib/score'
import { arrangeScore } from '@/lib/arrangement'
import { catalog } from '@/lib/catalog'
import {
  pendingReview,
  changeLibrary,
  type Store,
  type Upload as Recording,
  price,
  title,
  download,
  readScore,
} from '@/lib/library'
import {
  checkTranscription,
  clearDraft,
  storeDraft,
  saveProgress,
  resumeProgress,
  discardProgress,
  type Draft,
} from '@/lib/transcription-checkout'
import { transcriptionPrice } from '@/lib/transcription-price'
import offer from './transcription-offer.module.css'
import { Checkout } from './transcription-review'
import { AudioTrimmer } from './audio-trimmer'
import {
  prepareAudio,
  selectedSamples,
  type PreparedAudio,
  type SampleSettings,
  type Trim,
} from '@/lib/transcribe'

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

type UploadProps = {
  draft?: Draft
  reset: () => void
  signIn: (settings: Draft) => void
  existing: (item: Recording) => void
  owner?: string
  audioReview?: boolean
  notify: (message: string) => void
}

export function UploadForm(props: UploadProps) {
  const { owner } = props
  const [initial, setInitial] = useState<Draft | null | undefined>(props.draft ?? (owner ? null : undefined))
  useEffect(() => {
    if (!owner || initial !== null) return
    let active = true
    resumeProgress(owner)
      .catch(() => undefined)
      .then((restored) => {
        if (active) setInitial(restored)
      })
    return () => {
      active = false
    }
  }, [owner, initial])
  if (initial === null) return <WaveformSkeleton />
  return <RecordingForm {...props} draft={initial} />
}

function RecordingForm({ draft, signIn, existing, owner, audioReview, notify, reset }: UploadProps) {
  const [quote, setQuote] = useState(false)
  const [checking, setChecking] = useState(false)
  const [converting, setConverting] = useState(false)
  const [name, setName] = useState(draft?.title ?? '')
  const [composer, setComposer] = useState(draft?.composer ?? '')
  const [style, setStyle] = useState<PianoStyle>(draft?.style ?? 'Original')
  const [layout, setLayout] = useState<ScoreLayout>(draft?.layout ?? 'Standard')
  const [audio, setAudio] = useState<PreparedAudio>()
  const [trim, setTrim] = useState<Trim | undefined>(draft?.trim)
  const [decodeError, setDecodeError] = useState('')
  const [level, setLevel] = useState<PlayingLevel | undefined>(draft?.level)
  const [review, setReview] = useState(!!draft?.hybrid && !!audioReview)
  const [storageError, setStorageError] = useState(false)
  const [file, setFile] = useState<File | undefined>(draft?.file)
  const [loadingSample, setLoadingSample] = useState(false)
  const [sample, setSample] = useState<SampleSettings | undefined>(draft?.sample)
  const sampleRequest = useRef(0)
  const [drag, setDrag] = useState(false)
  const [link, setLink] = useState(draft?.reference ?? '')
  const [showLink, setShowLink] = useState(!!draft?.reference)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      sampleRequest.current++
      abort.current?.abort()
    },
    [],
  )
  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    const { signal } = controller
    prepareAudio(file, signal).then(
      (result) => {
        if (!signal.aborted) setAudio(result)
      },
      (e) => {
        if (!signal.aborted) setDecodeError(e instanceof Error ? e.message : 'Unable to read this file.')
      },
    )
    return () => controller.abort()
  }, [file])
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
        setComposer(composer)
        setName(piece.title)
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
    }
    setFile(undefined)
    setAudio(undefined)
    setDecodeError('')
    setTrim(undefined)
    if (!f.size || !/\.(wav|mp3|m4a)$/i.test(f.name))
      return setError('Choose a non-empty MP3, WAV or M4A file.')
    if (f.size > 30 * 1024 * 1024) return setError('Choose a file under 30 MB.')
    setFile(f)
    setName(
      f.name
        .replace(/\.[^.]+$/, '')
        .replace(/_/g, ' ')
        .slice(0, 100),
    )
    setComposer('')
    setError('')
  }
  const reference = showLink ? link.trim() : ''
  const settings = useMemo(
    () => ({
      file,
      trim,
      level,
      hybrid: review && !!audioReview,
      reference,
      sample,
      title: name,
      composer,
      style,
      layout,
      digest: audio?.digest,
    }),
    [file, trim, level, review, audioReview, reference, sample, name, composer, style, layout, audio?.digest],
  )

  useEffect(() => {
    if (!owner || !settings.file || !settings.digest) return
    let active = true
    saveProgress(owner, settings).then(
      () => {
        if (active) setStorageError(false)
      },
      () => {
        if (active) setStorageError(true)
      },
    )
    return () => {
      active = false
    }
  }, [owner, settings])

  async function discard() {
    try {
      if (owner && audio) await discardProgress(owner, audio.digest)
      await clearDraft()
      reset()
    } catch {
      setError('Could not remove the draft from this browser. Please try again.')
    }
  }

  async function run() {
    if (!owner) return signIn(settings)
    if (!file || !audio || !level || checking) return
    if (reference && !referenceURL(reference))
      return setError('Enter a valid HTTPS link to Spotify or YouTube.')
    setError('')
    const controller = new AbortController()
    abort.current = controller
    setChecking(true)
    try {
      selectedSamples(audio.mono, trim)
      const digest = audio.digest
      controller.signal.throwIfAborted()
      const grant = await checkTranscription(owner, digest, quote, controller.signal)
      if ('paymentRequired' in grant) {
        await saveProgress(owner, settings).catch(() => {
          throw new Error('Allow browser storage to keep your clip and settings during checkout.')
        })
        controller.signal.throwIfAborted()
        setStorageError(false)
        setQuote(true)
        return
      }
      if ('existing' in grant && grant.existing) {
        const result = await fetch('/api/library?id=' + grant.id, {
          headers: { 'x-piano-user': owner },
          signal: controller.signal,
        })
        if (!result.ok) throw new Error('Could not open the existing score. Refresh your library.')
        const item = await result.json()
        await discardProgress(owner, digest).catch(() => {})
        existing(item)
        notify(
          trim
            ? 'Opened the saved score for this file. No new clip was generated.'
            : 'Opened the saved score for this file.',
        )
        return
      }
      try {
        await storeDraft(owner, settings)
      } catch {
        throw new Error('Allow browser storage to keep your recording during checkout.')
      }
      if (controller.signal.aborted) return
      location.assign('url' in grant ? grant.url : '/transcribe/generating')
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Unable to read this file.')
    } finally {
      setChecking(false)
    }
  }
  if (converting)
    return (
      <Converter
        inline
        initialLink={showLink ? link : ''}
        initialFile={file}
        initialTrim={trim}
        onUse={(mp3, reference) => {
          if (mp3) choose(mp3)
          setShowLink(!!reference)
          setLink(reference ?? '')
          setConverting(false)
        }}
      />
    )
  if (quote && file && level && audio)
    return (
      <Checkout
        audio={audio}
        trim={trim}
        title={name.trim() || file.name}
        composer={composer.trim()}
        level={level}
        style={style}
        layout={layout}
        hybrid={settings.hybrid}
        checking={checking}
        error={error}
        pay={run}
        back={() => {
          setQuote(false)
          setError('')
        }}
      />
    )
  if (checking)
    return (
      <div className="processing" role="status">
        <LoaderCircle className="spin" size={35} />
        <h2 id="dialog-heading">Checking your recording…</h2>
        <p>{file?.name}</p>
      </div>
    )
  return (
    <>
      <div className={offer.recording}>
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
        <div
          className={['drop', file ? offer.loaded : '', drag ? 'over' : ''].join(' ')}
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
          {file ? (
            <>
              <button className={offer.fileButton} onClick={() => input.current?.click()}>
                <span className={offer.fileIcon}>
                  <FileMusic size={23} />
                </span>
                <span className={offer.fileName}>
                  <strong title={file.name}>{file.name}</strong>
                  {sample ? (
                    <small className="sample-credit">
                      Sample in {sample.beats}/{sample.denominator ?? 4} time at {sample.bpm} BPM
                    </small>
                  ) : (
                    <small>{(file.size / 1048576).toFixed(2)} MB</small>
                  )}
                </span>
                <span className={offer.replace}>
                  <ArrowLeftRight size={15} />
                  Replace
                </span>
              </button>
              {audio && (
                <button className={offer.exportClip} onClick={() => setConverting(true)}>
                  <Download size={15} />
                  {trim ? 'Export clip' : 'Export MP3'}
                </button>
              )}
            </>
          ) : (
            <>
              <h2>Upload audio</h2>
              <small>Drop an MP3, WAV or M4A here. Up to 30 MB and 5 minutes.</small>
              <button className={offer.choose} onClick={() => input.current?.click()}>
                <CloudUpload size={19} aria-hidden="true" />
                Choose a file
              </button>
            </>
          )}
        </div>
        {file &&
          (decodeError ? (
            <p role="alert" className="error">
              {decodeError}
            </p>
          ) : audio ? (
            <AudioTrimmer
              audio={audio}
              trim={trim}
              onTrim={(range) => {
                setTrim(range)
                setError('')
              }}
            />
          ) : (
            <WaveformSkeleton />
          ))}
        <div className={file ? offer.labels : offer.tools}>
          {file ? (
            <>
              <label>
                Score title
                <input
                  maxLength={100}
                  value={name}
                  placeholder="Use file name"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                Composer / Artist
                <input
                  maxLength={72}
                  value={composer}
                  placeholder="Optional"
                  onChange={(e) => setComposer(e.target.value)}
                />
              </label>
            </>
          ) : (
            <button
              className={offer.sample}
              disabled={loadingSample}
              onClick={loadSample}
              aria-label="Try a 30-second sample of Für Elise"
              title="Try a 30-second sample of Für Elise"
            >
              {loadingSample ? <LoaderCircle size={16} className="spin" /> : <Music2 size={16} />}
              {loadingSample ? 'Preparing…' : 'Try a sample'}
            </button>
          )}
          <button
            className="inline-link"
            aria-expanded={showLink}
            aria-label={showLink ? 'Remove reference link' : 'Add Spotify or YouTube link'}
            onClick={() => {
              setShowLink(!showLink)
              setError('')
            }}
          >
            <Link2 size={16} />
            {showLink ? 'Remove reference link' : 'Add Spotify or YouTube link'}
          </button>
          {!file && (
            <button
              className="inline-link use-mp3"
              disabled={loadingSample}
              onClick={() => setConverting(true)}
            >
              <Headphones size={16} />
              Convert a file to MP3
            </button>
          )}
        </div>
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
      </div>
      <div className={offer.settings}>
        <h2>Score settings</h2>
        <fieldset className="playing-level">
          <legend>Playing level</legend>
          <div>
            {playingLevels.map((option, index) => (
              <label key={option}>
                <input
                  type="radio"
                  name="playing-level"
                  value={option}
                  checked={level === option}
                  onChange={() => setLevel(option)}
                />
                <span>
                  <b className="bars" aria-hidden="true">
                    {[0, 1, 2].map((bar) => (
                      <i key={bar} className={bar <= index ? 'lit' : ''} />
                    ))}
                  </b>
                  {option}
                </span>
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
                  : 'Choose a playing level for this score.'}
          </small>
        </fieldset>

        <div>
          <label className={offer.option}>
            Piano style
            <select value={style} onChange={(e) => setStyle(e.target.value as PianoStyle)}>
              {pianoStyles.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <ChevronDown size={17} aria-hidden="true" />
          </label>
          <small aria-live="polite">{pianoStyleGuide[style]}</small>
        </div>
        <div>
          <label className={offer.option}>
            PDF spacing
            <select value={layout} onChange={(e) => setLayout(e.target.value as ScoreLayout)}>
              {scoreLayouts.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <ChevronDown size={17} aria-hidden="true" />
          </label>
          <small>
            {layout === 'Standard'
              ? 'Balanced spacing for everyday playing.'
              : layout === 'Spacious'
                ? 'More room between notes and staves for practice marks.'
                : 'Fit more music on each page for fewer page turns.'}
          </small>
        </div>
        {audioReview && (
          <div className={offer.preferences}>
            <label className="archive">
              <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} />
              Send audio to OpenAI for GPT piano transcription
            </label>
          </div>
        )}
      </div>
      <div className={offer.submit}>
        <div className={offer.privacy}>
          <p className="note">
            <LockKeyhole size={16} />
            <span>
              {!owner
                ? 'Sign in to generate and save your score.'
                : settings.hybrid
                  ? 'OpenAI receives only your selection. If GPT is unavailable, we’ll keep the score created in your browser.'
                  : 'Audio stays in this browser. Your score and piano MP3 go to My Library.'}
            </span>
          </p>
          {owner && file && audio && (
            <div className={offer.draft}>
              {storageError
                ? 'Browser storage unavailable. Your draft isn’t saved.'
                : 'Draft saved in this browser for 24 hours.'}
              <button type="button" onClick={discard}>
                Discard draft
              </button>
            </div>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className={offer.price}>
          <div>
            <strong>{transcriptionPrice}</strong> per file
          </div>
          <span>One playing level</span>
        </div>
        <button
          className="btn primary full"
          disabled={
            checking ||
            (!!file && !audio) ||
            (!!owner && (!file || !level)) ||
            !!(showLink && link.trim() && !referenceURL(link.trim()))
          }
          onClick={run}
        >
          <FileMusic size={18} aria-hidden="true" />
          {owner ? 'Create sheet music' : 'Sign in to transcribe'}
        </button>
      </div>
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
          <SheetSkeleton />
        )}
      </div>
    </div>
  )
}

export function ReviewInfo({ item, play }: { item: Recording; play?: ReactNode }) {
  return (
    <>
      <div className="info">
        {play}
        <small>
          {item.review === 'queued'
            ? 'GPT queued'
            : item.review === 'processing'
              ? 'GPT transcription in progress'
              : item.review === 'hybrid'
                ? 'GPT transcription'
                : item.review === 'applied'
                  ? 'OpenAI reviewed'
                  : item.review === 'unavailable'
                    ? 'Browser transcription · GPT unavailable'
                    : 'Transcribed in your browser'}{' '}
          {play && (
            <>
              · {item.score.beats}/{item.score.denominator ?? 4} time
            </>
          )}
        </small>
      </div>
      {pendingReview(item.review) && (
        <small role="status">You can close this tab. My Library will update when the score is ready.</small>
      )}
      {item.reference && referenceURL(item.reference) && (
        <a className="inline-link source" target="_blank" rel="noreferrer" href={item.reference}>
          Open reference <ArrowUpRight size={16} />
        </a>
      )}
    </>
  )
}

export function RecordingFiles({
  item,
  onDelete,
  syncing,
  retry,
}: {
  item: Recording
  onDelete: (item: Recording) => void
  syncing: boolean
  retry?: () => void
}) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  return (
    <>
      <ScoreActions item={item} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {item.owner && item.audioExt && (
        <button
          className="inline-link original"
          disabled={!!working}
          onClick={async () => {
            setWorking(true)
            try {
              const { url } = await changeLibrary(item.owner!, {
                action: 'download',
                id: item.id,
              })
              location.assign(url)
            } catch {
              setError('Could not load your original recording.')
            }
            setWorking(false)
          }}
        >
          <Download size={16} />
          Original recording · {item.audioExt.toUpperCase()}
        </button>
      )}
      {syncing && <small className="caption">Saving to your account…</small>}
      {retry && (
        <button className="inline-link original" onClick={retry}>
          Sync incomplete · Retry
        </button>
      )}
      {!syncing && (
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
  )
}

export function Details({
  item,
  play,
  onDelete,
  edit,
  syncing,
  retry,
  fresh,
}: {
  item: Recording
  play: ReactNode
  onDelete: (item: Recording) => void
  edit: (item: Recording) => void
  syncing: boolean
  retry?: () => void
  fresh: boolean
}) {
  const score = item.score
  const noteCount = useMemo(() => arrangeScore(score).notes.length, [score])
  return (
    <>
      <div className="eyebrow">
        {fresh ? (
          <>
            <Check size={17} />
            Your score is ready
          </>
        ) : (
          <>
            <Sparkles size={16} />
            Transcription
          </>
        )}
      </div>
      <div className="summary">
        <div>
          <h2 id="dialog-heading">{title(item)}</h2>
          <p>
            {(item.score.level ? item.score.level + ' · ' : '') +
              item.score.bpm +
              ' BPM · ' +
              noteCount +
              ' notes'}
          </p>
        </div>
      </div>
      <ReviewInfo item={item} play={play} />
      <Preview item={item} />
      <button className="btn secondary full edit-score" onClick={() => edit(item)}>
        <PencilLine size={17} />
        Edit MusicXML
      </button>

      <RecordingFiles item={item} syncing={syncing} retry={retry} onDelete={onDelete} />
    </>
  )
}

export function ScoreActions(
  props: { item: Recording } | { item: import('@/lib/catalog').Piece; store: Store; signIn: () => void },
) {
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const { item } = props
  const personal = 'score' in item
  const access = personal || !item.price || ('store' in props && props.store.owned.includes(item.id))
  async function action(type: 'buy' | 'pdf' | 'musicxml' | 'mp3') {
    setWorking(type)
    setError('')
    try {
      if (type === 'buy' && 'store' in props) {
        const response = await fetch('/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: item.id, userId: props.store.user?.id }),
        })
        const result = await response.json()
        if (!response.ok || !result.url) throw new Error(result.error || 'Could not start checkout.')
        location.assign(result.url)
        return
      }
      if (type !== 'buy') await download(item, type)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.')
    }
    setWorking('')
  }

  return (
    <>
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
                className={f === 'pdf' ? 'btn primary' : 'btn secondary'}
                key={f}
                onClick={() => action(f)}
                disabled={!!working}
              >
                {working === f ? <LoaderCircle className="spin" size={18} /> : <Download size={17} />}
                {['PDF', 'MusicXML', 'MP3'][i]}
              </button>
            ))}
          </div>
        </>
      ) : (
        'store' in props && (
          <>
            <p className="bundle">
              <FileText size={16} />
              {!item.freePdf && 'A4 PDF & '}MusicXML <Headphones size={16} />
              Piano MP3
            </p>
            {props.store.mode === 'stripe' && !props.store.user ? (
              <button
                className={item.freePdf ? 'btn secondary full' : 'btn primary full'}
                onClick={props.signIn}
              >
                Sign in to buy · {price(item)}
              </button>
            ) : (
              <button
                disabled={!!working || props.store.mode === 'disabled'}
                className={item.freePdf ? 'btn secondary full' : 'btn primary full'}
                onClick={() => action('buy')}
              >
                {working ? (
                  <LoaderCircle className="spin" />
                ) : props.store.mode === 'disabled' ? (
                  'Checkout unavailable'
                ) : (
                  (props.store.mode === 'demo'
                    ? 'Demo checkout'
                    : item.freePdf
                      ? 'Buy digital files'
                      : 'Buy sheet music') +
                  ' · ' +
                  price(item)
                )}
              </button>
            )}
            <small className="caption">
              {props.store.mode === 'demo'
                ? 'No charge. Demo purchases are saved in this browser.'
                : props.store.mode === 'disabled'
                  ? 'Paid downloads are currently unavailable.'
                  : 'Secure checkout by Stripe. Purchases sync to your account.'}
            </small>
          </>
        )
      )}
    </>
  )
}

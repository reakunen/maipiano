import { useState, useRef, useEffect, type ReactNode } from 'react'
import {
  X,
  Link2,
  SlidersHorizontal,
  Upload,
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
} from 'lucide-react'
import {
  type Item,
  changeLibrary,
  type Store,
  type Upload as Recording,
  price,
  title,
  readScore,
  download,
  artwork,
} from '@/lib/library'
import { transcribe } from '@/lib/transcribe'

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

export function Guide({ start }: { start: () => void }) {
  return (
    <>
      <div className="eyebrow">
        <Sparkles size={16} />
        AI transcription
      </div>
      <h2 id="dialog-heading">How it works</h2>
      <div className="steps">
        <div>
          <Upload />
          <div>
            <strong>Choose your audio</strong>
            <p>
              Use an MP3, WAV or M4A recording you have permission to transcribe. Clear solo piano works best.
            </p>
          </div>
        </div>
        <div>
          <Music2 />
          <div>
            <strong>Turn notes into a score</strong>
            <p>
              Basic Pitch detects notes in your browser. MyPiano estimates tempo and groups notes into two
              piano staves. Complex recordings may need edits.
            </p>
          </div>
        </div>
        <div>
          <Download />
          <div>
            <strong>Listen and download</strong>
            <p>
              Play a preview, print a PDF, edit the MusicXML in notation software, or download an MP3 of the
              piano playback.
            </p>
          </div>
        </div>
      </div>
      <button className="btn primary full" onClick={start}>
        <Upload size={18} />
        Upload audio
      </button>
    </>
  )
}

function referenceURL(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && /(^|\.)(youtube\.com|youtu\.be|spotify\.com)$/.test(url.hostname))
      return url.href
  } catch {}
  return ''
}

export function UploadForm({
  complete,
  cloud,
}: {
  complete: (item: Recording, file?: File) => void
  cloud: boolean
}) {
  const [backup, setBackup] = useState(false)
  const [file, setFile] = useState<File>()
  const [drag, setDrag] = useState(false)
  const [link, setLink] = useState('')
  const [showLink, setShowLink] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<number>()
  const input = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  function choose(f?: File) {
    if (!f) return
    setFile(undefined)
    if (!f.size || !/\.(wav|mp3|m4a)$/i.test(f.name))
      return setError('Choose a non-empty MP3, WAV or M4A file.')
    if (f.size > 30 * 1024 * 1024) return setError('Choose a file under 30 MB.')
    setFile(f)
    setError('')
  }
  async function run() {
    if (!file) return
    const reference = showLink ? link.trim() : ''
    if (reference && !referenceURL(reference))
      return setError('Enter a valid HTTPS link to Spotify or YouTube.')
    setError('')
    const controller = new AbortController()
    abort.current = controller
    setProgress(0)
    try {
      const score = await transcribe(file, setProgress, controller.signal)
      if (!controller.signal.aborted)
        complete(
          { id: crypto.randomUUID(), created: Date.now(), score, reference: referenceURL(reference) },
          backup && cloud ? file : undefined,
        )
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Unable to read this file.')
      setProgress(undefined)
    }
  }
  if (progress !== undefined)
    return (
      <div className="processing">
        <LoaderCircle className="spin" size={42} />
        <h2 id="dialog-heading">
          {progress < 0.08 ? 'Reading audio…' : progress < 0.95 ? 'Finding notes…' : 'Preparing your score…'}
        </h2>
        <p>{file?.name}</p>
        <progress value={progress} max={1} />
        <p aria-live="polite">{Math.round(progress * 100)}% · Keep this window open</p>
        <button className="btn secondary" onClick={() => abort.current?.abort()}>
          Cancel transcription
        </button>
      </div>
    )
  return (
    <>
      <div className="eyebrow">
        <Sparkles size={16} />
        AI transcription
      </div>
      <h2 id="dialog-heading">Upload audio</h2>
      <p>For best results, use a clear solo piano recording.</p>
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
            The link stays with your score. An audio file is required because streaming audio can’t be
            imported.
          </small>
        </div>
      )}
      {cloud && (
        <label className="archive">
          <input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} />
          Save original audio in my private library
        </label>
      )}
      <p className="note">
        <LockKeyhole size={16} />
        {cloud
          ? backup
            ? 'Your score and audio will sync to your account.'
            : 'Only your score and reference link will sync.'
          : 'Audio stays on this device.'}{' '}
        Only upload music you have permission to transcribe.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="btn primary full" disabled={!file} onClick={run}>
        <Sparkles size={18} />
        Create sheet music
      </button>
    </>
  )
}

function Preview({ item }: { item: Item }) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false,
      url = ''
    Promise.all([readScore(item, true), import('@/lib/exports')])
      .then(async ([score, { previewPage }]) => {
        if (cancelled) return
        const svg = await previewPage(score)
        if (cancelled) return
        url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
        setSrc(url)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [item])
  return (
    <div className="preview">
      {failed ? (
        'Score preview unavailable'
      ) : src ? (
        <img alt={'Sheet music preview of ' + title(item)} src={src} />
      ) : (
        <LoaderCircle className="spin" />
      )}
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
  const [name, setName] = useState(score.title)
  const [bpm, setBpm] = useState(score.bpm)
  const [meter, setMeter] = useState(score.beats + '/' + (score.denominator ?? 4))
  function apply() {
    const scale = bpm / score.bpm
    const [beats, denominator] = meter.split('/').map(Number)
    // Preserve playback timing when counting the pulse at half or double tempo.
    const notes = score.notes.map((n) => ({ ...n, start: n.start * scale, duration: n.duration * scale }))
    finish({
      ...item,
      detectedTempo,
      score: { ...score, title: name.trim(), bpm, notes, beats, denominator: denominator === 8 ? 8 : 4 },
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
        Time signature
        <select value={meter} onChange={(e) => setMeter(e.target.value)}>
          {['2/4', '3/4', '4/4', '6/8', '9/8', '12/8'].map((m) => (
            <option key={m}>{m}</option>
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
          <p>{personal ? item.score.bpm + ' BPM · ' + item.score.notes.length + ' notes' : item.composer}</p>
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
            Estimated score · {item.score.beats}/{item.score.denominator ?? 4} time
          </small>
        ) : (
          <small>
            {item.level} · {item.key} · {item.pages} {item.pages === 1 ? 'page' : 'pages'}
          </small>
        )}
      </div>
      {personal && item.reference && referenceURL(item.reference) && (
        <a className="inline-link source" target="_blank" rel="noreferrer" href={item.reference}>
          Open reference <ArrowUpRight size={16} />
        </a>
      )}
      <Preview item={item} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {access ? (
        <>
          <h3>Download files</h3>
          <div className="downloads">
            {(['pdf', 'musicxml', 'mp3'] as const).map((f, i) => (
              <button className="btn secondary" key={f} onClick={() => action(f)} disabled={!!working}>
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
                  const { url } = await changeLibrary(item.owner!, { action: 'download', id: item.id })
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
            PDF &amp; MusicXML <Headphones size={16} />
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

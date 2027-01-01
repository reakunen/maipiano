import { useMemo, useState, useRef, useEffect, type ReactNode } from 'react'
import {
  X,
  Piano,
  AudioLines,
  CircleHelp,
  Check,
  Music2,
  Monitor,
  Download,
  LockKeyhole,
  FileMusic,
  ArrowLeftRight,
  ArrowLeft,
  ArrowRight,
  FileText,
  LoaderCircle,
  Headphones,
  ArrowUpRight,
  CloudUpload,
} from 'lucide-react'
import { useShop } from './shop-context'
import { WaveformSkeleton } from './skeletons'
import Link from 'next/link'
import { referenceURL } from '@/lib/reference'
import { recordingTypes, recordingLabels, type RecordingType } from '@/lib/score'
import { catalog } from '@/lib/catalog'
import {
  pendingReview,
  changeLibrary,
  type Store,
  type Upload as Recording,
  price,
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
  prepareConversion: (draft: Draft) => void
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

const sources = {
  solo: { icon: Piano, hint: 'Keep the notes and chords of a solo performance.' },
  mix: { icon: AudioLines, hint: 'Simplify a band or song with vocals into one piano part.' },
  unsure: { icon: CircleHelp, hint: 'Use standard note detection in your browser.' },
}

const methods = {
  browser: { icon: Monitor, label: 'In browser', hint: 'Detect notes on this device with Basic Pitch.' },
  piano: { icon: Piano, label: 'Solo piano', hint: 'Capture both hands in a solo piano recording.' },
  arrange: { icon: Music2, label: 'Full song for piano', hint: 'Follow the recorded melody and bass for two hands.' },
  cover: {
    icon: Piano,
    label: 'Piano Cover',
    hint: 'Keep the tune and write a new accompaniment. Uncertain passages use the detected notes.',
  },
  isolate: { icon: Piano, label: 'Isolate piano', hint: 'Pick out just the piano from the mix.' },
}

const soloMethods = ['browser', 'piano'] as const
const mixMethods = ['browser', 'arrange', 'cover', 'isolate'] as const
const formSteps = [
  { id: 'recording', label: 'Recording' },
  { id: 'sound', label: 'Sound' },
  { id: 'score', label: 'Score' },
] as const
type FormStep = (typeof formSteps)[number]['id']

function RecordingChoice({
  group,
  value,
  label,
  hint,
  icon: Icon,
  checked,
  onChange,
}: {
  group: string
  value: string
  label: string
  hint: string
  icon: typeof Piano
  checked: boolean
  onChange: () => void
}) {
  const description = group + '-' + value
  return (
    <label>
      <input
        type="radio"
        name={group}
        value={value}
        required
        checked={checked}
        onChange={onChange}
        aria-label={label}
        aria-describedby={description}
      />
      <Icon size={24} strokeWidth={1.7} aria-hidden="true" />
      <span>
        <strong>{label}</strong>
        <small id={description}>{hint}</small>
      </span>
      <i aria-hidden="true">
        <Check size={13} strokeWidth={3} />
      </i>
    </label>
  )
}

function RecordingForm({
  draft,
  prepareConversion,
  signIn,
  existing,
  owner,
  audioReview,
  notify,
  reset,
}: UploadProps) {
  const { store } = useShop()
  const [quote, setQuote] = useState(false)
  const [checking, setChecking] = useState(false)
  const [name, setName] = useState(draft?.title ?? '')
  const [composer, setComposer] = useState(draft?.composer ?? '')
  const [audio, setAudio] = useState<PreparedAudio>()
  const [trim, setTrim] = useState<Trim | undefined>(draft?.trim)
  const [decodeError, setDecodeError] = useState('')
  const [recordingType, setRecordingType] = useState<RecordingType | undefined>(draft?.recordingType)
  const [specialist, setSpecialist] = useState<Draft['specialist']>(
    store.specialist && (draft?.specialist !== 'cover' || store.cover) ? draft?.specialist : undefined,
  )
  const [discarding, setDiscarding] = useState(false)
  const [file, setFile] = useState<File | undefined>(draft?.file)
  const [step, setStep] = useState<FormStep>(draft?.file && draft.recordingType ? 'score' : 'recording')
  const stepHeading = useRef<HTMLElement | null>(null)
  const setStepHeading = (node: HTMLElement | null) => {
    stepHeading.current = node
  }
  const [loadingSample, setLoadingSample] = useState(false)
  const [sample, setSample] = useState<SampleSettings | undefined>(draft?.sample)
  const sampleRequest = useRef(0)
  const [drag, setDrag] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const submittedClip = useRef<File | undefined>(undefined)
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
        setSpecialist(undefined)
        setRecordingType('solo')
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
  function choose(f?: File, range?: Trim) {
    if (!f) return
    submittedClip.current = undefined
    sampleRequest.current++
    setLoadingSample(false)
    setSample(undefined)
    setSpecialist(undefined)
    setRecordingType(undefined)
    setFile(undefined)
    setAudio(undefined)
    setDecodeError('')
    setTrim(range)
    setStep('recording')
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
  const settings = useMemo(
    () => ({
      file,
      trim,
      recordingType,
      hybrid: !!audioReview && !specialist,
      specialist,
      sample,
      title: name,
      composer,
      digest: audio?.digest,
    }),
    [file, trim, recordingType, specialist, audioReview, sample, name, composer, audio?.digest],
  )

  const savedDigest = useRef(draft?.digest)
  const [saveResult, setSaveResult] = useState<{ settings: typeof settings; ok: boolean }>()
  useEffect(() => {
    if (discarding || !owner || !settings.file || !settings.digest) return
    savedDigest.current = settings.digest
    let active = true
    saveProgress(owner, settings).then(
      () => {
        if (active) setSaveResult({ settings, ok: true })
      },
      () => {
        if (active) setSaveResult({ settings, ok: false })
      },
    )
    return () => {
      active = false
    }
  }, [owner, settings, discarding])

  async function discard() {
    // Leave the uploader empty on reload, even when Replace interrupts decoding or a save.
    setDiscarding(true)
    const digest = audio?.digest ?? savedDigest.current
    try {
      await Promise.all([owner && digest && discardProgress(owner, digest), clearDraft()])
    } catch {
      notify('Could not clear the saved draft. It may return when you reload.')
    } finally {
      reset()
    }
  }

  async function run(usePlan = false) {
    if (!owner) return signIn(settings)
    if (!file || !audio || !recordingType || checking) return
    setError('')
    const controller = new AbortController()
    abort.current = controller
    setChecking(true)
    try {
      selectedSamples(audio.mono, trim)
      const digest = audio.digest
      controller.signal.throwIfAborted()
      const grant = await checkTranscription(owner, digest, quote, controller.signal, usePlan)
      if ('paymentRequired' in grant) {
        await saveProgress(owner, settings).catch(() => {
          throw new Error('Allow browser storage to keep your clip and settings during checkout.')
        })
        controller.signal.throwIfAborted()
        setSaveResult({ settings, ok: true })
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
        controller.signal.throwIfAborted()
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
  // A click on Transcribe audio starts the normal entitlement check once the
  // selected file is decoded. Restored drafts never submit themselves.
  useEffect(() => {
    if (discarding || !audio || !file || submittedClip.current !== file || !recordingType) return
    submittedClip.current = undefined
    void run()
  }, [audio, file, recordingType, discarding])

  if (discarding) return <p role="status">Removing recording…</p>
  if (quote && file && recordingType && audio)
    return (
      <Checkout
        audio={audio}
        trim={trim}
        title={name.trim() || file.name}
        composer={composer.trim()}
        recordingType={recordingType}
        specialist={settings.specialist}
        hybrid={settings.hybrid}
        checking={checking}
        error={error}
        pay={() => run()}
        usePlan={() => run(true)}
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
  const stepIndex = formSteps.findIndex((item) => item.id === step)
  const showMethods = !!(store.specialist && recordingType && recordingType !== 'unsure')
  function go(next: FormStep) {
    setStep(next)
    queueMicrotask(() => stepHeading.current?.focus())
  }
  return (
    <>
      {file && audio && (
        <ol className={offer.steps} aria-label="Transcription steps">
          {formSteps.map((item, index) => {
            const complete = index < stepIndex
            const active = item.id === step
            const enabled =
              item.id === 'recording' || (item.id === 'sound' && !!audio) || (item.id === 'score' && !!recordingType)
            return (
              <li key={item.id} data-complete={complete || undefined} aria-current={active ? 'step' : undefined}>
                <button type="button" disabled={!enabled} onClick={() => !active && go(item.id)}>
                  <span className={offer.marker} aria-hidden="true">
                    {complete ? <Check size={16} strokeWidth={2.6} /> : index + 1}
                  </span>
                  {item.label}
                </button>
              </li>
            )
          })}
        </ol>
      )}
      {file && step === 'recording' && audio && (
        <h2 ref={setStepHeading} tabIndex={-1} className={offer.stepTitle}>
          Your recording
        </h2>
      )}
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
              <div className={offer.fileInfo}>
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
                <button type="button" className={offer.replace} onClick={discard}>
                  <ArrowLeftRight size={15} />
                  Replace
                </button>
              </div>
              {audio && (
                <Link
                  className={offer.exportClip}
                  href="/mp3-converter"
                  onNavigate={() => prepareConversion(settings)}
                >
                  <Download size={15} />
                  {trim ? 'Export clip' : 'Export MP3'}
                </Link>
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
              <span className={offer.uploadPrice}>
                {transcriptionPrice} per score{store.plans && ' or use your plan'}
              </span>
            </>
          )}
        </div>
        {file &&
          step === 'recording' &&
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
        {file && step === 'recording' ? (
          <div className={offer.labels}>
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
          </div>
        ) : !file ? (
          <div className={offer.tools}>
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
            <Link
              className="inline-link"
              href="/mp3-converter"
              onNavigate={() => prepareConversion(settings)}
            >
              <Headphones size={16} />
              Convert a file to MP3
            </Link>
          </div>
        ) : null}
      </div>
      {audio && step === 'sound' && (
        <fieldset className={offer.sources}>
          <legend ref={setStepHeading} tabIndex={-1}>
            What’s in your recording?
          </legend>
          <p className={offer.stepHint}>Choose the closest match. This decides how the piano part is arranged.</p>
          <div>
            {recordingTypes.map((value) => (
              <RecordingChoice
                key={value}
                group="recording-type"
                value={value}
                label={recordingLabels[value]}
                icon={sources[value].icon}
                hint={
                  value === 'unsure' && audioReview
                    ? 'Let GPT listen for a solo instrument or a mix.'
                    : sources[value].hint
                }
                checked={recordingType === value}
                onChange={() => {
                  setSpecialist(undefined)
                  setRecordingType(value)
                }}
              />
            ))}
          </div>
        </fieldset>
      )}
      {audio && step === 'score' && showMethods && (
        <fieldset className={offer.sources}>
          <legend ref={setStepHeading} tabIndex={-1}>
            Transcription method
          </legend>
          <p className={offer.stepHint}>Pick how MaiPiano should turn this recording into a piano score.</p>
          <div>
            {(recordingType === 'solo'
              ? soloMethods
              : mixMethods.filter((method) => method !== 'cover' || store.cover)
            ).map((value) => (
              <RecordingChoice
                key={value}
                group="transcription-method"
                value={value}
                {...methods[value]}
                checked={(specialist ?? 'browser') === value}
                onChange={() => {
                  setSpecialist(value === 'browser' ? undefined : value)
                }}
              />
            ))}
          </div>
        </fieldset>
      )}
      {audio && step === 'score' && !showMethods && (
        <div className={offer.sources}>
          <h2 ref={setStepHeading} tabIndex={-1}>
            Create your score
          </h2>
          <p className={offer.stepHint}>Create a piano score from this recording.</p>
        </div>
      )}
      {audio && step === 'score' && recordingType && (
        <dl className={offer.summary}>
          <div>
            <dt>Recording</dt>
            <dd>{name.trim() || file?.name}</dd>
          </div>
          <div>
            <dt>Sound</dt>
            <dd>{recordingLabels[recordingType]}</dd>
          </div>
          {showMethods && (
            <div>
              <dt>Method</dt>
              <dd>{methods[specialist ?? 'browser'].label}</dd>
            </div>
          )}
        </dl>
      )}
      {file && audio && step !== 'score' && (
        <div className={offer.stepNav}>
          {step === 'sound' && (
            <button type="button" className="btn" onClick={() => go('recording')}>
              <ArrowLeft size={18} aria-hidden="true" />
              Back
            </button>
          )}
          <button
            type="button"
            className="btn primary"
            disabled={step === 'sound' && !recordingType}
            onClick={() => go(step === 'recording' ? 'sound' : 'score')}
          >
            Continue
            <ArrowRight size={18} aria-hidden="true" />
          </button>
        </div>
      )}
      {file && audio && step === 'score' && (
        <div className={offer.stepNav}>
          <button type="button" className="btn" onClick={() => go('sound')}>
            <ArrowLeft size={18} aria-hidden="true" />
            Back
          </button>
        </div>
      )}
      {owner && file && audio && step !== 'score' && (
        <div className={offer.draft}>
          {saveResult?.settings !== settings
            ? 'Saving draft…'
            : saveResult?.ok
              ? 'Draft saved in this browser for 24 hours.'
              : 'Browser storage unavailable. Your draft isn’t saved.'}
          <button type="button" onClick={discard}>
            Discard draft
          </button>
        </div>
      )}
      {(!file || (audio && step === 'score')) && (
      <div className={offer.submit}>
        <div className={offer.privacy}>
          <p className="note">
            <LockKeyhole size={16} />
            <span>
              {!owner
                ? 'Sign in to generate and save your score.'
                : specialist
                  ? 'MaiPiano processes your clip on its server, then deletes it.'
                  : settings.hybrid
                    ? 'OpenAI receives only your selection to create the score. If GPT is unavailable, we’ll keep the score created in your browser.'
                    : 'Audio stays in this browser. Your score and piano MP3 go to My Library.'}
            </span>
          </p>
          {owner && file && audio && (
            <div className={offer.draft}>
              {saveResult?.settings !== settings
                ? 'Saving draft…'
                : saveResult.ok
                  ? 'Draft saved in this browser for 24 hours.'
                  : 'Browser storage unavailable. Your draft isn’t saved.'}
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
        {(file || store.plans) && (
          <div className={offer.price}>
            {store.plans ? (
              <>
                <Link href="/pricing" className="inline-link">
                  View plans
                </Link>
                {file && <span>{transcriptionPrice} once or use your plan</span>}
              </>
            ) : (
              <>
                <div>
                  <strong>{transcriptionPrice}</strong> per file
                </div>
                <span>One piano score</span>
              </>
            )}
          </div>
        )}
        <button
          className="btn primary full"
          disabled={checking || (!!file && !audio) || (!!owner && (!file || !recordingType))}
          onClick={() => run()}
        >
          <FileMusic size={18} aria-hidden="true" />
          {owner ? 'Create sheet music' : 'Sign in to transcribe'}
        </button>
      </div>
      )}
    </>
  )
}

export function ReviewInfo({ item }: { item: Recording }) {
  return (
    <>
      <div className="info">
        <small>
          {item.review === 'queued'
            ? 'Transcription queued'
            : item.review === 'processing'
              ? 'Transcription in progress'
              : item.review === 'specialist'
                ? 'Piano model'
                : item.review === 'assisted'
                  ? 'Piano model · GPT reviewed'
                  : item.review === 'hybrid'
                    ? 'GPT transcription'
                    : item.review === 'applied'
                      ? 'OpenAI reviewed'
                      : item.review === 'unavailable'
                        ? 'Browser transcription · Cloud review unavailable'
                        : 'Transcribed in your browser'}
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

export function RecordingFiles({ item, retry }: { item: Recording; retry?: () => void }) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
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
      {retry && (
        <button className="inline-link original" onClick={retry}>
          Sync incomplete · Retry
        </button>
      )}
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

import { useEffect, useMemo, useRef } from 'react'
import { ArrowLeft, FileMusic, FileText, Headphones, LoaderCircle, LockKeyhole, History } from 'lucide-react'
import { transcriptionPrice } from '@/lib/transcription-price'
import { selectedSamples, type PreparedAudio, type Trim } from '@/lib/transcribe'
import { recordingLabels, type RecordingType } from '@/lib/score'
import { sampleRate } from '@/lib/notation'
import { AudioTrimmer, timestamp } from './audio-trimmer'
import styles from './transcription-offer.module.css'

type Props = {
  title: string
  composer: string
  audio: PreparedAudio
  trim?: Trim
  recordingType: RecordingType
  level: string
  style: string
  layout: string
  hybrid: boolean
  checking: boolean
  error: string
  back: () => void
  pay: () => void
}

export function Checkout({
  title,
  composer,
  audio,
  trim,
  recordingType,
  level,
  style,
  layout,
  hybrid,
  checking,
  error,
  back,
  pay,
}: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [])
  const clip = useMemo(() => {
    const mono = selectedSamples(audio.mono, trim)
    return { ...audio, mono, duration: mono.length / sampleRate }
  }, [audio, trim])
  return (
    <div className={styles.review}>
      <button className={styles.back} disabled={checking} onClick={back}>
        <ArrowLeft size={17} /> Back to upload
      </button>
      <div className={styles.columns}>
        <div>
          <h1 tabIndex={-1} ref={heading}>
            Review your order
          </h1>
          <div className={styles.clip}>
            <strong>{title}</strong>
            {composer && <span>{composer}</span>}
            <AudioTrimmer audio={clip} />
          </div>
          <dl className={styles.details}>
            <div>
              <dt>Selected audio</dt>
              <dd>
                {timestamp(trim?.start ?? 0)} to {timestamp(trim?.end ?? audio.duration)}
              </dd>
            </div>
            <div>
              <dt>Recording</dt>
              <dd>{recordingLabels[recordingType]}</dd>
            </div>
            <div>
              <dt>Playing level</dt>
              <dd>{level}</dd>
            </div>
            <div>
              <dt>Piano style</dt>
              <dd>{style}</dd>
            </div>
            <div>
              <dt>PDF spacing</dt>
              <dd>{layout}</dd>
            </div>
            <div>
              <dt>Transcription</dt>
              <dd>{hybrid ? 'GPT with Basic Pitch' : 'Basic Pitch in browser'}</dd>
            </div>
          </dl>
          <p className={styles.saved}>
            <History size={16} />
            Draft saved in this browser for 24 hours.
          </p>
        </div>
        <aside className={styles.order} aria-label="Order summary">
          <h2>One piano score</h2>
          <p>All three files will be saved in My Library.</p>
          <ul>
            <li>
              <FileText />
              <div>
                <strong>Printable PDF</strong>
                <span>Print your score or read it on screen.</span>
              </div>
            </li>
            <li>
              <FileMusic />
              <div>
                <strong>Editable MusicXML</strong>
                <span>Change notes in your score editor.</span>
              </div>
            </li>
            <li>
              <Headphones />
              <div>
                <strong>Piano MP3</strong>
                <span>Listen and practice along.</span>
              </div>
            </li>
          </ul>
          <div className={styles.total}>
            One-time payment
            <div>
              USD <strong>{transcriptionPrice}</strong>
            </div>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="btn primary full" disabled={checking} onClick={pay}>
            {checking ? <LoaderCircle className="spin" size={18} /> : <LockKeyhole size={18} />}
            Pay {transcriptionPrice} with Stripe
          </button>
          <p className={styles.after}>
            Transcription starts after payment. Keep this tab open while we prepare your recording.
          </p>
        </aside>
      </div>
    </div>
  )
}

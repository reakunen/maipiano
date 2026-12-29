import { useEffect, useMemo, useRef } from 'react'
import { ArrowLeft, FileMusic, FileText, Headphones, LoaderCircle, LockKeyhole, History } from 'lucide-react'
import Link from 'next/link'
import { useShop } from './shop-context'
import { useMembership } from './pricing'
import { Skeleton } from './skeletons'
import { monthlyLimit, monthlyPrice, transcriptionPrice } from '@/lib/transcription-price'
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
  specialist?: import('@/lib/notation').Specialist
  hybrid: boolean
  checking: boolean
  error: string
  back: () => void
  pay: () => void
  usePlan: () => void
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
  specialist,
  checking,
  error,
  back,
  pay,
  usePlan: redeem,
}: Props) {
  const { store } = useShop()
  const { info, loading, unavailable } = useMembership()
  const covered = info?.active && info.remaining > 0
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
              <dd>
                {specialist
                  ? { piano: 'Solo piano', arrange: 'Full song arrangement', isolate: 'Isolated piano' }[
                      specialist
                    ] + (hybrid ? ' with GPT review' : '')
                  : hybrid
                    ? 'GPT with Basic Pitch'
                    : 'Basic Pitch in browser'}
              </dd>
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
          {!loading && !unavailable && (
            <div className={styles.total}>
              {covered ? (
                <>
                  {info.remaining} of {monthlyLimit} recordings left{' '}
                  <div>
                    <strong>Included</strong>
                  </div>
                </>
              ) : (
                <>
                  One-time payment
                  <div>
                    USD <strong>{transcriptionPrice}</strong>
                  </div>
                </>
              )}
            </div>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {loading ? (
            <Skeleton height={48} />
          ) : (
            unavailable || (
              <>
                {info?.active && !covered && (
                  <p>You’ve used this month’s recordings. This purchase is separate.</p>
                )}
                <button className="btn primary full" disabled={checking} onClick={covered ? redeem : pay}>
                  {checking ? <LoaderCircle className="spin" size={18} /> : <LockKeyhole size={18} />}
                  {covered ? 'Use 1 recording' : 'Pay ' + transcriptionPrice + ' with Stripe'}
                </button>
                <p className={styles.after}>
                  {covered
                    ? 'No additional charge. Keep this tab open while we prepare your recording.'
                    : 'Transcription starts after payment. Keep this tab open while we prepare your recording.'}
                </p>
                {store.plans && (
                  <Link className="inline-link" href="/pricing">
                    {info?.subscribed
                      ? 'Manage subscription'
                      : monthlyLimit + ' recordings for ' + monthlyPrice + ' / month'}
                  </Link>
                )}
              </>
            )
          )}
        </aside>
      </div>
    </div>
  )
}

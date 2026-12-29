'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useEffectEvent, useState, type CSSProperties } from 'react'
import { ArrowRight, Check, CircleAlert } from 'lucide-react'
import { useShop } from './shop-context'
import { checkTranscription, clearDraft, discardProgress, restoreDraft } from '@/lib/transcription-checkout'
import { prepareAudio, selectedSamples, transcribe } from '@/lib/transcribe'
import { encodePCM, sampleRate, queueRecording, specialistAudio, type ReviewAudio } from '@/lib/notation'
import { pendingReview, time, title } from '@/lib/library'
import { referenceURL } from '@/lib/reference'
import styles from './generation.module.css'

type Task = {
  id: string
  seconds: number
  hybrid: boolean
  title: string
  monthly?: boolean
  resumed?: boolean
  digest?: string
}

function Piano() {
  return (
    <div className={styles.piano} aria-hidden="true">
      {Array.from({ length: 21 }, (_, i) => (
        <span key={i} style={{ '--delay': i * 0.11 + 's' } as CSSProperties}>
          {![2, 6].includes(i % 7) && <i />}
        </span>
      ))}
    </div>
  )
}

export function GenerationView() {
  const router = useRouter()
  const { store, ready, generate, track, uploads, syncing, failed } = useShop()
  const owner = store.user?.id
  const [task, setTask] = useState<Task>()
  const [progress, setProgress] = useState(0)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const save = useEffectEvent(generate)
  const watch = useEffectEvent(track)
  const row = uploads.find((item) => item.id === task?.id)
  const pending = pendingReview(row?.review)
  const busy = !submitted || (!!task && syncing.includes(task.id))
  const awaiting = row && 'remote' in row && row.awaitingScore
  const done = !busy && !pending && !!row && !awaiting

  useEffect(() => {
    if (!owner || !ready) return
    const controller = new AbortController()
    const { signal } = controller
    async function start(user: string) {
      const resume = new URLSearchParams(location.search).get('score')
      if (resume) {
        // This ID only selects a status from the authenticated user's library.
        const saved = history.state?.generation
        const seconds = saved?.id === resume && Number.isFinite(saved.seconds) ? saved.seconds : 0
        setTask({ id: resume, seconds, title: '', hybrid: false, resumed: true })
        setSubmitted(true)
        return
      }
      const draft = await restoreDraft(user, true)
      signal.throwIfAborted()
      if (!draft?.file || !draft.level || !draft.digest)
        throw new Error('Select the same file again to continue with your purchase.')
      const audio = await prepareAudio(draft.file, signal)
      if (audio.digest !== draft.digest) throw new Error('Select the original recording to continue.')
      const grant = await checkTranscription(user, audio.digest, false, signal)
      signal.throwIfAborted()
      if (!('id' in grant)) throw new Error('We couldn’t verify payment yet. Try again in a moment.')
      const samples = selectedSamples(audio.mono, draft.trim)
      const hybrid = !!draft.hybrid && !!store.audioReview && (!draft.specialist || !!store.specialist)
      const seconds = samples.length / sampleRate
      setTask({
        id: grant.id,
        monthly: grant.monthly,
        seconds,
        digest: audio.digest,
        title: draft.title || draft.file.name,
        hybrid: !!draft.hybrid || !!draft.specialist,
      })
      if (!grant.existing) {
        const specialist = store.specialist ? draft.specialist : undefined
        let local
        try {
          local = await transcribe(draft.file.name, samples, grant.id, setProgress, signal, {
            sample: draft.sample && draft.trim?.start ? { ...draft.sample, pickupOffset: 0 } : draft.sample,
            level: draft.level,
            recordingType: draft.recordingType,
          })
        } catch (error) {
          signal.throwIfAborted()
          if (!store.recovery || (!hybrid && !specialist)) throw error
        }
        signal.throwIfAborted()
        setProgress(1)
        let input: ReviewAudio | undefined
        if (specialist) {
          try {
            input = { ...(await specialistAudio(draft.file, draft.trim)), specialist, gpt: hybrid }
          } catch (error) {
            if (!local) throw error
          }
        } else if (hybrid) input = { pcm: encodePCM(samples), channels: 1, gpt: true }
        signal.throwIfAborted()
        if (!local) {
          if (!input) throw new Error('No notes found. Try another selection.')
          await queueRecording(grant.id, user, input, {
            title: draft.title?.trim() || draft.file.name.slice(0, 100),
            composer: draft.composer?.trim() || '',
            style: draft.style,
            layout: draft.layout,
            level: draft.level,
            recordingType: draft.recordingType,
          })
          signal.throwIfAborted()
          await watch(grant.id, user)
        } else {
          const score = {
            ...local,
            title: draft.title?.trim() || local.title,
            composer: draft.composer?.trim() || '',
            style: draft.style,
            layout: draft.layout,
          }
          await save(
            {
              id: grant.id,
              created: Date.now(),
              score,
              detectedTempo: local.bpm,
              review: (draft.hybrid || draft.specialist) && !input ? 'unavailable' : undefined,
              reference: draft.reference ? referenceURL(draft.reference) : undefined,
            },
            input,
          )
        }
        signal.throwIfAborted()
      }
      history.replaceState(
        { generation: { id: grant.id, seconds, started: Date.now() } },
        '',
        '?score=' + encodeURIComponent(grant.id),
      )
      setSubmitted(true)
    }
    start(owner).catch((reason) => {
      if (!signal.aborted)
        setError(reason instanceof Error ? reason.message : 'Please try again with the same file.')
    })
    return () => controller.abort()
  }, [owner, ready, store.audioReview, store.specialist, store.recovery])

  useEffect(() => {
    if (!submitted || !owner || !task?.digest || !row || awaiting || failed[row.id]) return
    void discardProgress(owner, task.digest).catch(() => {})
    void clearDraft().catch(() => {})
  }, [submitted, owner, task, row, failed, awaiting])

  useEffect(() => {
    if (!owner || !busy || error) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy, error, owner])

  useEffect(() => {
    if (!pending || busy) return
    const start = history.state?.generation?.started ?? Date.now()
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 60000)))
    update()
    const timer = setInterval(update, 15000)
    return () => clearInterval(timer)
  }, [pending, busy])

  const problem =
    error ||
    (ready && !owner
      ? 'Sign in with the account used for checkout to continue.'
      : submitted && awaiting && !pending
        ? 'We couldn’t transcribe this selection. Reopen your recording to try again.'
        : submitted && !row
          ? 'We couldn’t find this score. Check My Library or select your file again.'
          : task && failed[task.id]
            ? 'Your score hasn’t synced yet. Open it in this tab to retry or download a copy.'
            : '')
  // Only leave a mounted generation page, after the save and any review finish.
  // Back should never replay the checkout return.
  const destination = done && !problem ? '/library/' + encodeURIComponent(row.id) : null
  useEffect(() => {
    if (destination) router.replace(destination)
  }, [destination, router])

  const minutes = Math.max(1, Math.ceil((task?.seconds ?? 0) / 45))
  const stage = !task
    ? 'Checking your recording'
    : done
      ? 'Opening your score'
      : !busy
        ? row?.review === 'queued'
          ? 'Waiting to transcribe'
          : 'Writing your score'
        : progress < 1
          ? 'Finding the notes'
          : task.hybrid
            ? 'Sending your selection'
            : 'Preparing your files'
  const message =
    problem ||
    (done
      ? 'Saved to My Library.'
      : busy
        ? 'Keep this tab open while we prepare your recording.'
        : !task?.seconds
          ? 'You can close this tab and check My Library later.'
          : elapsed >= minutes
            ? 'This is taking longer than expected. You can close this tab and check My Library later.'
            : 'You can close this tab. Check My Library in about ' +
              (minutes - elapsed) +
              (minutes - elapsed === 1 ? ' minute.' : ' minutes.'))

  return (
    <section className={styles.page} data-active={!problem && !done}>
      <div className={styles.caption}>
        {problem ? <CircleAlert size={17} /> : task ? <Check size={17} /> : null}
        {problem
          ? 'Transcription paused'
          : task?.resumed
            ? 'My Library'
            : task
              ? task.monthly
                ? 'Included in your plan'
                : 'Payment confirmed'
              : 'Piano transcription'}
      </div>
      <h1>{problem ? 'Let’s get you back on track' : done ? stage : 'Creating your sheet music'}</h1>
      <p className={styles.track}>
        {task?.title || (row && title(row))}
        {task?.seconds ? ' · ' + time(task.seconds) : ''}
      </p>
      <Piano />
      {!problem && !done && (
        <div className={styles.progress}>
          <strong role="status">{stage}</strong>
          {progress > 0 && progress < 1 && <span>{Math.floor(progress * 100)}%</span>}
        </div>
      )}
      <p className={styles.message} role={problem ? 'alert' : undefined}>
        {message}
      </p>
      <div className={styles.actions}>
        {row && failed[row.id] ? (
          <Link className="btn primary" href={'/library/' + encodeURIComponent(row.id)} replace>
            Open unsynced score <ArrowRight size={17} />
          </Link>
        ) : (
          problem && (
            <Link className="btn primary" href="/transcribe">
              Back to Transcribe
            </Link>
          )
        )}
        {!busy || problem ? (
          <Link className="inline-link" href="/library">
            My Library <ArrowRight size={16} />
          </Link>
        ) : null}
      </div>
    </section>
  )
}

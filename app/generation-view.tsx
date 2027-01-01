'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useEffectEvent, useState, type CSSProperties } from 'react'
import { ArrowRight, Check, CircleAlert, Clock3, Ellipsis } from 'lucide-react'
import { useShop } from './shop-context'
import { checkTranscription, clearDraft, discardProgress, restoreDraft } from '@/lib/transcription-checkout'
import { prepareAudio, selectedSamples, transcribe } from '@/lib/transcribe'
import {
  encodePCM,
  reviewMinutes,
  sampleRate,
  queueRecording,
  specialistAudio,
  type ReviewAudio,
} from '@/lib/notation'
import { pendingReview, time, title } from '@/lib/library'
import { resolveLevel } from '@/lib/adaptive-level'
import { savedReference } from '@/lib/reference'
import styles from './generation.module.css'

type Task = {
  id: string
  seconds: number
  minutes?: number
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

const steps = ['File received', 'Listening', 'Detecting notes', 'Creating score']

function GenerationSteps({ current }: { current: number }) {
  return (
    <ol className={styles.steps} aria-label="Transcription progress">
      {steps.map((label, index) => {
        const complete = index < current
        const active = index === current
        return (
          <li
            key={label}
            aria-current={active ? 'step' : undefined}
            data-complete={complete}
            aria-label={complete ? label + ', complete' : label}
          >
            <span className={styles.marker} aria-hidden="true">
              {complete ? <Check size={18} /> : active ? <Ellipsis size={20} /> : index + 1}
            </span>
            {label}
          </li>
        )
      })}
    </ol>
  )
}

export function GenerationView() {
  const router = useRouter()
  const { store, ready, generate, track, uploads, syncing, failed } = useShop()
  const owner = store.user?.id
  const [task, setTask] = useState<Task>()
  const [progress, setProgress] = useState(0)
  const [phase, setPhase] = useState<'checking' | 'listening' | 'detecting' | 'saving' | 'recovering'>(
    'checking',
  )
  const [startedAt, setStartedAt] = useState(0)
  const [submittedAt, setSubmittedAt] = useState(0)
  const submitted = submittedAt > 0
  const [error, setError] = useState('')
  const [now, setNow] = useState(0)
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
      const opened = Date.now()
      setStartedAt(opened)
      const resume = new URLSearchParams(location.search).get('score')
      if (resume) {
        // This ID only selects a status from the authenticated user's library.
        await watch(resume, user)
        signal.throwIfAborted()
        const saved = history.state?.generation
        const seconds = saved?.id === resume && Number.isFinite(saved.seconds) ? saved.seconds : 0
        const minutes = saved?.id === resume && Number.isFinite(saved.minutes) ? saved.minutes : undefined
        setTask({ id: resume, seconds, minutes, title: '', hybrid: false, resumed: true })
        if (saved?.id === resume && Number.isFinite(saved.opened)) setStartedAt(saved.opened)
        setSubmittedAt(saved?.id === resume && Number.isFinite(saved.started) ? saved.started : opened)
        return
      }
      const draft = await restoreDraft(user, true)
      signal.throwIfAborted()
      if (!draft?.file || !draft.digest)
        throw new Error('Select the same file again to continue with your purchase.')
      setPhase('listening')
      const audio = await prepareAudio(draft.file, signal)
      if (audio.digest !== draft.digest) throw new Error('Select the original recording to continue.')
      const grant = await checkTranscription(user, audio.digest, false, signal)
      signal.throwIfAborted()
      if (!('id' in grant)) throw new Error('We couldn’t verify payment yet. Try again in a moment.')
      const samples = selectedSamples(audio.mono, draft.trim)
      if (!grant.existing && draft.specialist === 'cover' && (!store.cover || draft.recordingType !== 'mix'))
        throw new Error('Piano Cover is unavailable. Return to Transcribe to choose another method for this purchase.')
      const specialist = store.specialist ? draft.specialist : undefined
      const hybrid = !!store.audioReview && !specialist
      const seconds = samples.length / sampleRate
      const minutes = grant.existing ? undefined : reviewMinutes(seconds, specialist, hybrid)
      setTask({
        id: grant.id,
        monthly: grant.monthly,
        seconds,
        minutes,
        digest: audio.digest,
        title: draft.title || draft.file.name,
        hybrid: hybrid || !!specialist,
      })
      if (grant.existing) {
        await watch(grant.id, user)
        signal.throwIfAborted()
      } else {
        setPhase('detecting')
        let local
        try {
          local = await transcribe(draft.file.name, samples, grant.id, setProgress, signal, {
            sample: draft.sample && draft.trim?.start ? { ...draft.sample, pickupOffset: 0 } : draft.sample,
            recordingType: draft.recordingType,
          })
        } catch (error) {
          signal.throwIfAborted()
          if (!store.recovery || (!hybrid && !specialist)) throw error
        }
        signal.throwIfAborted()
        setPhase(local ? 'saving' : 'recovering')
        let input: ReviewAudio | undefined
        if (specialist) {
          try {
            input = { ...(await specialistAudio(draft.file, draft.trim)), specialist, gpt: false }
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
            adaptive: true,
            recordingType: draft.recordingType,
          })
          signal.throwIfAborted()
          await watch(grant.id, user)
        } else {
          const score = resolveLevel({
            ...local,
            adaptive: true,
            title: draft.title?.trim() || local.title,
            composer: draft.composer?.trim() || '',
          })
          await save(
            {
              id: grant.id,
              created: Date.now(),
              score,
              detectedTempo: local.bpm,
              review: (hybrid || specialist) && !input ? 'unavailable' : undefined,
              reference: savedReference(draft.reference),
            },
            input,
          )
        }
        signal.throwIfAborted()
      }
      const started = Date.now()
      history.replaceState(
        { generation: { id: grant.id, seconds, minutes, opened, started } },
        '',
        '?score=' + encodeURIComponent(grant.id),
      )
      setSubmittedAt(started)
    }
    start(owner).catch((reason) => {
      if (!signal.aborted)
        setError(reason instanceof Error ? reason.message : 'Please try again with the same file.')
    })
    return () => controller.abort()
  }, [owner, ready, store.audioReview, store.specialist, store.cover, store.recovery])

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

  useEffect(() => {
    if (!startedAt || problem || done) return
    const update = () => setNow(Date.now())
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [startedAt, problem, done])

  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000))
  const waitMinutes = submitted ? Math.max(0, Math.floor((now - submittedAt) / 60000)) : 0
  const remaining = (task?.minutes ?? 0) - waitMinutes
  // A queued recovery has no detected notes until the server produces a score.
  function status(): [number, string] {
    if (done) return [steps.length, 'Opening your score']
    if (submitted) {
      if (row?.review === 'queued') return awaiting ? [2, 'Waiting to transcribe'] : [3, 'Queued for review']
      return awaiting ? [2, 'Analyzing your recording'] : [3, 'Refining your score']
    }
    switch (phase) {
      case 'checking':
        return [0, 'Checking your recording']
      case 'listening':
        return [1, 'Preparing your audio']
      case 'detecting':
        return [2, 'Finding the notes']
      case 'recovering':
        return [2, 'Sending your selection']
      case 'saving':
        return [3, task?.hybrid ? 'Sending your selection' : 'Preparing your files']
    }
  }
  const [step, stage] = status()
  const message =
    problem ||
    (done
      ? 'Saved to My Library.'
      : busy
        ? 'Keep this tab open while we prepare your recording.'
        : remaining > 0
          ? `You can close this tab. Check My Library in about ${remaining} ${remaining === 1 ? 'minute' : 'minutes'}.`
          : 'You can close this tab. My Library will update when your score is ready.')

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
      {!problem && (
        <>
          <GenerationSteps current={step} />
          <div className={styles.progress}>
            <strong role="status">{stage}</strong>
            {phase === 'detecting' && progress > 0 && progress < 1 && (
              <span>{Math.floor(progress * 100)}%</span>
            )}
            <span className={styles.elapsed} role="timer">
              <Clock3 size={15} aria-hidden="true" /> Elapsed {time(elapsed)}
            </span>
          </div>
        </>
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

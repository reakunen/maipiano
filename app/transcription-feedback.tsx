'use client'

import { Star } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { changeLibrary } from '@/lib/library'
import { feedbackTopics, type Feedback, type Rating } from '@/lib/feedback'
import { Modal } from './dialogs'
import styles from './transcription-feedback.module.css'

function Stars({
  value,
  select,
  large = false,
}: {
  value: number
  select: (stars: number) => void
  large?: boolean
}) {
  const [hover, setHover] = useState(0)
  return (
    <div
      className={styles.stars}
      role="group"
      aria-label="Transcription rating"
      onMouseLeave={() => setHover(0)}
    >
      {[1, 2, 3, 4, 5].map((stars) => (
        <button
          key={stars}
          type="button"
          aria-label={`Rate ${stars} out of 5 stars`}
          aria-pressed={value === stars}
          aria-haspopup={large ? undefined : 'dialog'}
          onMouseEnter={() => setHover(stars)}
          onClick={() => select(stars)}
        >
          <Star
            size={large ? 29 : 21}
            strokeWidth={1.7}
            className={stars <= (hover || value) ? styles.filled : undefined}
          />
        </button>
      ))}
    </div>
  )
}

export function TranscriptionFeedback({ owner, id, rating }: { owner: string; id: string; rating: Rating }) {
  const [saved, setSaved] = useState(rating.feedback)
  const [draft, setDraft] = useState<Feedback>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [status, setStatus] = useState('')

  function open(stars: number) {
    setStatus('')
    setError(false)
    setDraft({
      stars,
      comment: saved?.comment ?? '',
      topics: saved?.topics ?? [],
      allowTraining: saved?.allowTraining ?? false,
    })
  }
  function close() {
    if (!busy) setDraft(undefined)
  }
  async function submit(feedback: Feedback | null) {
    if (busy) return
    setBusy(true)
    setError(false)
    try {
      await changeLibrary(owner, {
        action: 'feedback',
        id,
        revision: rating.revision,
        feedback,
      })
      setSaved(feedback ?? undefined)
      setDraft(undefined)
      setStatus(feedback ? 'Thanks for your feedback!' : 'Feedback removed.')
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.prompt}>
      {saved ? (
        <button type="button" className={styles.edit} onClick={() => open(saved.stars)}>
          Edit feedback
        </button>
      ) : (
        <span>Rate this transcription</span>
      )}
      <Stars value={saved?.stars ?? 0} select={open} />
      <span role="status">{status}</span>
      {draft &&
        createPortal(
          <Modal close={close}>
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault()
                void submit({ ...draft, comment: draft.comment.trim() })
              }}
            >
              <h2 id="dialog-heading">Rate this transcription</h2>
              <p>How well does the score match what you heard?</p>
              <fieldset disabled={busy}>
                <Stars large value={draft.stars} select={(stars) => setDraft({ ...draft, stars })} />
                <div className={styles.topics} role="group" aria-label="Feedback topics">
                  {feedbackTopics.map((topic) => {
                    const active = draft.topics.includes(topic)
                    return (
                      <button
                        key={topic}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            topics: active
                              ? draft.topics.filter((t) => t !== topic)
                              : [...draft.topics, topic],
                          })
                        }
                      >
                        {topic}
                      </button>
                    )
                  })}
                </div>
                <label className={styles.comment}>
                  Tell us more <span>(optional)</span>
                  <textarea
                    maxLength={1000}
                    rows={3}
                    value={draft.comment}
                    placeholder="What sounded right? Where did it go off track?"
                    onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
                  />
                </label>
                <label className={styles.consent}>
                  <input
                    type="checkbox"
                    checked={draft.allowTraining}
                    onChange={(e) => setDraft({ ...draft, allowTraining: e.target.checked })}
                  />
                  <span>
                    Allow MaiPiano to use this score and feedback to train future transcription models.
                    <small>Optional. Your original audio is excluded.</small>
                  </span>
                </label>
                {error && <p role="alert">We couldn’t save your changes. Try again or reload the score.</p>}
                <div className={styles.actions}>
                  {saved && (
                    <button className={styles.remove} type="button" onClick={() => submit(null)}>
                      Remove feedback
                    </button>
                  )}
                  <button type="button" className="btn secondary" onClick={close}>
                    Cancel
                  </button>
                  <button className="btn primary" type="submit">
                    {busy ? 'Saving…' : saved ? 'Save changes' : 'Submit feedback'}
                  </button>
                </div>
              </fieldset>
            </form>
          </Modal>,
          document.body,
        )}
    </div>
  )
}

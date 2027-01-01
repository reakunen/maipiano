'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, CloudCheck, PencilLine, Piano, Printer, Trash2 } from 'lucide-react'
import { recordingLabels } from '@/lib/score'
import { time, type Upload } from '@/lib/library'
import type { renderTranscription } from '@/lib/transcription-pages'
import { useShop } from './shop-context'
import { RecordingFiles, ReviewInfo } from './dialogs'
import { Bars, ScoreReader } from './score-view'
import { LibraryAccess, LibraryItem } from './library-access'
import { SheetSkeleton } from './skeletons'
import { TranscriptionFeedback } from './transcription-feedback'
import { Difficulty } from './difficulty'
import styles from './score-view.module.css'

type Sheets = Awaited<ReturnType<typeof renderTranscription>>

export function LibraryScore({ id }: { id: string }) {
  return (
    <LibraryAccess>
      <LibraryItem id={id}>{(item) => <Transcription item={item} />}</LibraryItem>
    </LibraryAccess>
  )
}

export function Transcription({ item, sidebar }: { item: Upload; sidebar?: (sheets?: Sheets) => ReactNode }) {
  const { recordingControls } = useShop()
  const { syncing, edit, onDelete, retry } = recordingControls(item)
  const { score } = item
  const fifths = score.fifths ?? 0
  const [sheets, setSheets] = useState<Sheets>()
  const [deleting, setDeleting] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const urls: string[] = []
    setSheets(undefined)
    setFailed(false)
    import('@/lib/transcription-pages')
      .then(async ({ renderTranscription }) => {
        const result = await renderTranscription(score, controller.signal, urls)
        if (!controller.signal.aborted) setSheets(result)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => {
      controller.abort()
      urls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [score])

  return (
    <ScoreReader
      piece={item}
      source="full"
      duration={sheets?.duration ?? 0}
      pages={sheets?.pages ?? []}
      timeline={sheets?.timeline ?? []}
      ratio={210 / 297}
      renderPages={(playback) =>
        sheets ? (
          <div className={styles.sheets}>
            {sheets.urls.map((url, index) => (
              <div className={styles.page} key={url}>
                <img
                  width={2100}
                  height={2970}
                  src={url}
                  alt={score.title + ', page ' + (index + 1) + ' of ' + sheets.urls.length}
                />
                <Bars playback={playback} page={index} />
              </div>
            ))}
          </div>
        ) : failed ? (
          <p role="alert">We couldn’t display the sheet music. Try downloading the PDF.</p>
        ) : (
          <div role="status" aria-label="Preparing sheet music" aria-busy="true">
            <SheetSkeleton full />
          </div>
        )
      }
    >
      {(_, roll) =>
        sidebar ? (
          sidebar(sheets)
        ) : (
          <aside className={styles.details} aria-label="Score details">
            <div className={styles.libraryHeader}>
              <Link href="/library">
                <ChevronLeft size={16} /> My Library
              </Link>
              <span role="status">
                {syncing ? (
                  'Saving…'
                ) : retry ? (
                  'Not synced'
                ) : (
                  <>
                    <CloudCheck size={17} /> Saved
                  </>
                )}
              </span>
            </div>
            <h1>{score.title}</h1>
            {score.composer && score.composer !== 'Personal upload' && <p>{score.composer}</p>}
            <div className={styles.instrument}>
              <Piano size={19} /> Piano solo {score.level && <Difficulty level={score.level} />}
            </div>
            <dl className={styles.stats}>
              <div>
                <dt>{score.tempos?.length ? 'Initial tempo' : 'Tempo'}</dt>
                <dd>{score.bpm} BPM</dd>
              </div>
              <div>
                <dt>Length</dt>
                <dd>{sheets ? time(sheets.duration) : '—'}</dd>
              </div>
              <div>
                <dt>Notes</dt>
                <dd>{sheets ? sheets.noteCount.toLocaleString() : '—'}</dd>
              </div>
              <div>
                <dt>Pages</dt>
                <dd>{sheets?.urls.length ?? '—'}</dd>
              </div>
            </dl>
            <p className={styles.tip}>
              {roll
                ? 'Follow the falling notes as they reach the keys.'
                : (sheets && !sheets.timeline.length) || failed
                  ? 'Press play to hear your score on piano.'
                  : 'Select a measure to hear it on piano.'}
            </p>
            {item.owner && item.rating && !syncing && !retry && (
              <TranscriptionFeedback
                key={item.rating.revision}
                owner={item.owner}
                id={item.id}
                rating={item.rating}
              />
            )}
            <div className={styles.actions}>
              <button className="btn secondary" onClick={() => edit(item)}>
                <PencilLine size={16} /> Edit MusicXML
              </button>
              <button className="btn secondary" disabled={!sheets} onClick={() => window.print()}>
                <Printer size={17} /> Print score
              </button>
            </div>
            <div className={styles.files}>
              <RecordingFiles item={item} retry={retry} />
            </div>
            <dl className={styles.settings} aria-label="Score settings">
              {score.adaptive && (
                <div>
                  <dt>Level selection</dt>
                  <dd>Adaptive</dd>
                </div>
              )}
              {score.arrangement && (
                <div>
                  <dt>Arrangement</dt>
                  <dd>{score.arrangement === 'cover' ? 'Piano Cover' : 'Detected parts only'}</dd>
                </div>
              )}
              {score.recordingType && (
                <div>
                  <dt>Recording</dt>
                  <dd>{recordingLabels[score.recordingType]}</dd>
                </div>
              )}
              <div>
                <dt>Time signature</dt>
                <dd>
                  {score.beats}/{score.denominator ?? 4}
                </dd>
              </div>
              <div>
                <dt>Key signature</dt>
                <dd>{fifths === 0 ? 'No sharps or flats' : Math.abs(fifths) + (fifths < 0 ? ' ♭' : ' ♯')}</dd>
              </div>
            </dl>
            {score.arrangement === 'faithful' && (
              <p className={styles.tip}>
                We couldn’t identify enough of the accompaniment to write a cover. This score keeps the
                parts we could detect.
              </p>
            )}
            <ReviewInfo item={item} />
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
          </aside>
        )
      }
    </ScoreReader>
  )
}

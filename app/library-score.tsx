'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ChevronLeft, PencilLine, Piano, Printer } from 'lucide-react'
import { time, type Upload } from '@/lib/library'
import type { renderTranscription } from '@/lib/transcription-pages'
import { useShop } from './shop-context'
import { RecordingFiles, ReviewInfo } from './dialogs'
import { Bars, ScoreReader } from './score-view'
import { LibraryAccess, LibraryItem } from './library-access'
import { SheetSkeleton } from './skeletons'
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

function Transcription({ item }: { item: Upload }) {
  const { recordingControls } = useShop()
  const { syncing, edit, onDelete, retry } = recordingControls(item)
  const { score } = item
  const fifths = score.fifths ?? 0
  const [sheets, setSheets] = useState<Sheets>()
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
      {(_, roll) => (
        <aside className={styles.details} aria-label="Score details">
          <Link href="/library">
            <ChevronLeft size={16} /> My Library
          </Link>
          <h1>{score.title}</h1>
          {score.composer && score.composer !== 'Personal upload' && <p>{score.composer}</p>}
          <div className={styles.instrument}>
            <Piano size={19} /> Piano solo {score.level && <Difficulty level={score.level} />}
          </div>
          <dl>
            <div>
              <dt>Tempo</dt>
              <dd>{score.bpm} BPM</dd>
            </div>
            <div>
              <dt>Length</dt>
              <dd>{sheets ? time(sheets.duration) : '—'}</dd>
            </div>
            <div>
              <dt>Pages</dt>
              <dd>{sheets?.urls.length ?? '—'}</dd>
            </div>
          </dl>
          <dl className={styles.settings} aria-label="Score settings">
            <div>
              <dt>Piano style</dt>
              <dd>{score.style ?? 'Original'}</dd>
            </div>
            <div>
              <dt>PDF spacing</dt>
              <dd>{score.layout ?? 'Standard'}</dd>
            </div>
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
          {!roll && sheets?.timeline.length ? (
            <p className={styles.tip}>Select a measure to hear it on piano.</p>
          ) : null}
          <div className={styles.actions}>
            <button className="btn secondary" onClick={() => edit(item)}>
              <PencilLine size={16} /> Edit MusicXML
            </button>
            <button className="btn secondary" disabled={!sheets} onClick={() => window.print()}>
              <Printer size={17} /> Print score
            </button>
          </div>
          <div className={styles.files}>
            <RecordingFiles item={item} onDelete={onDelete} syncing={syncing} retry={retry} />
          </div>
          <ReviewInfo item={item} />
        </aside>
      )}
    </ScoreReader>
  )
}

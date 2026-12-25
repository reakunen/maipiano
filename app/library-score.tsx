'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ChevronLeft, PencilLine, Piano, Printer, SlidersHorizontal } from 'lucide-react'
import { resolveRecording, time, type Recording, type Upload } from '@/lib/library'
import type { renderTranscription } from '@/lib/transcription-pages'
import { useShop } from './shop-context'
import { Adjust, Modal, RecordingFiles, ReviewInfo } from './dialogs'
import { Bars, ScoreReader } from './score-view'
import { ReaderSkeleton, SheetSkeleton } from './skeletons'
import { Difficulty } from './difficulty'
import styles from './score-view.module.css'

type Sheets = Awaited<ReturnType<typeof renderTranscription>>

export function LibraryScore({ id }: { id: string }) {
  const { uploads, ready, store, open, accountStatus, libraryUnavailable } = useShop()
  if (!ready) return <ReaderSkeleton />
  if (accountStatus || libraryUnavailable)
    return (
      <div className="empty">
        <p role="alert">{accountStatus ? 'We couldn’t load your account.' : 'We couldn’t load your library.'}</p>
        <button className="btn primary" onClick={() => location.reload()}>
          Try again
        </button>
      </div>
    )
  if (!store.user)
    return (
      <div className="empty">
        <p>Sign in to view your private transcription.</p>
        <button className="btn primary" onClick={() => open('account')}>
          Sign in to My Library
        </button>
      </div>
    )
  const row = uploads.find((item) => item.id === id)
  if (!row)
    return (
      <div className="empty">
        <p>This score isn’t in your library.</p>
        <Link className="inline-link" href="/library">
          Back to My Library
        </Link>
      </div>
    )
  if (!('remote' in row)) return <Transcription item={row} />
  return <StoredScore key={[row.owner, row.id, row.revision, row.review, row.audioExt].join('/')} row={row} />
}

function StoredScore({ row }: { row: Recording }) {
  // A refreshed library index can replace the row without changing its revision.
  const [source] = useState(row)
  const [item, setItem] = useState<Upload>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    resolveRecording(source).then(
      (result) => {
        if (live) setItem(result)
      },
      () => {
        if (live) setFailed(true)
      },
    )
    return () => {
      live = false
    }
  }, [source])
  if (failed)
    return (
      <div className="empty">
        <p role="alert">Your score couldn’t load.</p>
        <button className="btn secondary" onClick={() => location.reload()}>
          Try again
        </button>
      </div>
    )
  return item ? <Transcription item={item} /> : <ReaderSkeleton />
}

function Transcription({ item }: { item: Upload }) {
  const { recordingControls, player } = useShop()
  const { syncing, edit, onUpdate, onDelete, retry } = recordingControls(item)
  const { score } = item
  const [adjust, setAdjust] = useState(false)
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
      {() => (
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
          {sheets?.timeline.length ? (
            <p className={styles.tip}>Select a measure to hear it on piano.</p>
          ) : null}
          <div className={styles.actions}>
            <button
              className="btn secondary"
              disabled={syncing}
              onClick={() => {
                player.stop()
                setAdjust(true)
              }}
            >
              <SlidersHorizontal size={16} /> Adjust score
            </button>
            <button className="btn secondary" onClick={() => edit(item)}>
              <PencilLine size={16} /> Edit MusicXML
            </button>
          </div>
          <button className="btn secondary full" disabled={!sheets} onClick={() => window.print()}>
            <Printer size={17} /> Print score
          </button>
          <div className={styles.files}>
            <RecordingFiles item={item} onDelete={onDelete} syncing={syncing} retry={retry} />
          </div>
          <ReviewInfo item={item} />
          {adjust && (
            <Modal close={() => setAdjust(false)}>
              <Adjust
                item={item}
                cancel={() => setAdjust(false)}
                finish={(next) => {
                  setAdjust(false)
                  onUpdate(next)
                }}
              />
            </Modal>
          )}
        </aside>
      )}
    </ScoreReader>
  )
}

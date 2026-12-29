'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { ChevronLeft, Download, FileMusic, Globe2, Link2, LockKeyhole, Printer, Trash2 } from 'lucide-react'
import { type Sheet, type SheetDetail, sheetAsset } from '@/lib/sheets'
import { useShop } from './shop-context'
import { Pages, ScoreReader } from './score-view'
import { Transcription } from './library-score'
import { ScoreActions } from './dialogs'
import { Difficulty } from './difficulty'
import { ReaderSkeleton } from './skeletons'
import { Rights, sheetRequest } from './sheet-uploads'
import styles from './score-view.module.css'
import sheetStyles from './sheet-uploads.module.css'

export function SheetReader({ id }: { id: string }) {
  const [detail, setDetail] = useState<SheetDetail>()
  const [error, setError] = useState('')
  const [printed, setPrinted] = useState<{ url: string; ratio: number }>()
  useEffect(() => {
    const controller = new AbortController()
    sheetRequest<SheetDetail>('?id=' + encodeURIComponent(id), { signal: controller.signal }).then(
      (result) => {
        if (!controller.signal.aborted) setDetail(result)
      },
      (e) => {
        if (!controller.signal.aborted) setError(e.message)
      },
    )
    return () => controller.abort()
  }, [id])
  if (error)
    return (
      <div className="empty">
        <p role="alert">{error}</p>
        <Link className="inline-link" href="/browse">
          Browse sheet music
        </Link>
      </div>
    )
  if (!detail) return <ReaderSkeleton />
  const { sheet, score, mine } = detail
  const item = score ? { id, created: sheet.created, score } : undefined
  const pdf = sheetAsset(id, 'pdf')
  function sidebar(pages?: number, printable = false) {
    return (
      <aside className={styles.details} aria-label="Score details">
        <div className={styles.libraryHeader}>
          <Link href={mine ? '/library' : '/browse'}>
            <ChevronLeft size={16} />
            {mine ? 'My Library' : 'Sheet Music'}
          </Link>
          <span>
            {sheet.published ? (
              <>
                <Globe2 size={16} />
                Public
              </>
            ) : (
              <>
                <LockKeyhole size={16} />
                Private
              </>
            )}
          </span>
        </div>
        <h1>{sheet.title}</h1>
        {sheet.composer && <p>{sheet.composer}</p>}
        <div className={styles.instrument}>
          <FileMusic size={18} />
          {score ? 'MusicXML' : 'PDF'}
          {pages ? ' (' + pages + (pages === 1 ? ' page)' : ' pages)') : ''}
          {sheet.level && <Difficulty level={sheet.level} />}
        </div>
        {score && <p className={styles.tip}>Select a measure to hear it on piano.</p>}
        <button className="btn secondary full" disabled={!printable} onClick={() => window.print()}>
          <Printer size={17} />
          Print score
        </button>
        {item ? (
          <div className={styles.files}>
            <ScoreActions item={item} />
          </div>
        ) : (
          <a href={pdf} download={sheet.title + '.pdf'} className="btn primary full">
            <Download size={17} />
            Download PDF
          </a>
        )}
        <Sharing sheet={sheet} mine={mine} changed={(next) => setDetail({ ...detail!, sheet: next })} />
      </aside>
    )
  }
  if (item) return <Transcription item={item} sidebar={(sheets) => sidebar(sheets?.urls.length, !!sheets)} />
  return (
    <ScoreReader
      source="full"
      duration={0}
      pages={Array.from({ length: sheet.pages ?? 1 }, () => [])}
      timeline={[]}
      ratio={printed?.ratio}
      renderPages={(playback) => (
        <Pages title={sheet.title} pdf={pdf} onReady={setPrinted} playback={playback} />
      )}
    >
      {() => sidebar(sheet.pages, !!printed)}
    </ScoreReader>
  )
}

function Sharing({ sheet, mine, changed }: { sheet: Sheet; mine: boolean; changed: (sheet: Sheet) => void }) {
  const router = useRouter()
  const { store } = useShop()
  const [intent, setIntent] = useState<'delete' | 'visibility'>()
  const [busy, setBusy] = useState(false)
  const [rights, setRights] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const owner = store.user?.id
  async function change() {
    if (!owner || !intent || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await sheetRequest<Sheet>('', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-piano-user': owner },
        body: JSON.stringify({ action: intent, id: sheet.id, published: !sheet.published, rights }),
      })
      if (intent === 'delete') {
        router.replace('/library')
        return
      }
      changed(result)
      setRights(false)
      setNotice('')
      setIntent(undefined)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Try again.')
    } finally {
      setBusy(false)
    }
  }
  async function copy() {
    const url = location.origin + '/scores/' + sheet.id
    try {
      await navigator.clipboard.writeText(url)
      setNotice('Link copied')
    } catch {
      setNotice(url)
    }
  }
  return (
    <div className={sheetStyles.manage}>
      {sheet.published && (
        <>
          <button className="inline-link" onClick={copy}>
            <Link2 size={17} />
            Copy public link
          </button>
          {notice && <p role="status">{notice}</p>}
        </>
      )}
      {mine && owner && (
        <>
          <h3>{sheet.published ? 'Published for free' : 'Only you can see this score'}</h3>
          {intent === 'delete' ? (
            <p>Delete this upload from My Library{sheet.published ? ' and Sheet Music' : ''}?</p>
          ) : (
            <p>
              {sheet.published
                ? 'Anyone can find and download it in Sheet Music. Making it private disables the public link.'
                : 'Publish it in Sheet Music so anyone can read, print and download it for free.'}
            </p>
          )}
          {intent === 'visibility' && !sheet.published && <Rights checked={rights} change={setRights} />}
          <div className={sheetStyles.choices}>
            {intent ? (
              <>
                <button
                  className="btn primary"
                  disabled={busy || (intent === 'visibility' && !sheet.published && !rights)}
                  onClick={change}
                >
                  {intent === 'delete' ? 'Delete' : sheet.published ? 'Make private' : 'Publish now'}
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    setIntent(undefined)
                    setError('')
                    setRights(false)
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button className="btn secondary" onClick={() => setIntent('visibility')}>
                  {sheet.published ? 'Unpublish' : 'Publish for free'}
                </button>
                <button className="inline-link" onClick={() => setIntent('delete')}>
                  <Trash2 size={15} />
                  Delete upload
                </button>
              </>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </div>
  )
}

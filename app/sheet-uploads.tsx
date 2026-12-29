'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, FileMusic, Globe2, LockKeyhole, Upload, X } from 'lucide-react'
import { playingLevels } from '@/lib/score'
import { sheetAsset, uploadBytes, type Sheet } from '@/lib/sheets'
import type { PreparedSheet } from '@/lib/prepare-sheet'
import { Difficulty } from './difficulty'
import styles from './sheet-uploads.module.css'

export async function sheetRequest<T>(query: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/sheets' + query, { cache: 'no-store', ...init })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.error || 'Could not load sheet music. Please try again.')
  return data
}

export function useSheetList(scope?: string) {
  const [result, setResult] = useState<{ scope: string; items: Sheet[]; error?: boolean }>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!scope) return
    let live = true
    const load = () =>
      sheetRequest<Sheet[]>(scope === 'public' ? '' : '?mine=1').then(
        (items) => {
          if (live) setResult({ scope, items })
        },
        () => {
          if (live) setResult({ scope, items: [], error: true })
        },
      )
    void load()
    window.addEventListener('focus', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
    }
  }, [scope, attempt])
  return {
    items: result?.scope === scope ? result?.items : undefined,
    error:
      result?.scope === scope && result?.error ? (
        <p role="alert">
          Couldn’t load uploaded scores.{' '}
          <button className="inline-link" onClick={() => retry(attempt + 1)}>
            Try again
          </button>
        </p>
      ) : null,
  }
}

export function SheetCards({ items, library = false }: { items: Sheet[]; library?: boolean }) {
  return items.map((item) => <SheetCard key={item.id} item={item} library={library} />)
}

export function SheetCard({ item, library = false }: { item: Sheet; library?: boolean }) {
  return (
    <article className="card">
      <div className="cover">
        <img className={styles.cover} src={sheetAsset(item.id, 'cover')} loading="lazy" alt="" />
        <div className={'cover-controls ' + styles.strip}>
          <FileMusic size={16} />
          {item.format === 'pdf' ? 'PDF' : 'MusicXML'}
          {library && (
            <span>
              {item.published ? <Globe2 size={14} /> : <LockKeyhole size={14} />}
              {item.published ? 'Public' : 'Private'}
            </span>
          )}
        </div>
      </div>
      <div className="card-title">
        <Link href={'/scores/' + item.id}>{item.title}</Link>
        {!library && <strong>Free</strong>}
      </div>
      <div className="card-meta">
        <p>{item.composer}</p>
        {item.level && <Difficulty level={item.level} />}
      </div>
    </article>
  )
}

export function Rights({ checked, change }: { checked: boolean; change: (value: boolean) => void }) {
  return (
    <label className={styles.check}>
      <input type="checkbox" required checked={checked} onChange={(e) => change(e.target.checked)} />I have
      the right to share this score for free.
    </label>
  )
}

export function SheetUpload({ owner, close }: { owner: string; close: () => void }) {
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [sheet, setSheet] = useState<PreparedSheet>()
  const [preview, setPreview] = useState('')
  const [published, setPublished] = useState(false)
  const [rights, setRights] = useState(false)
  useEffect(() => {
    if (!sheet) return
    const url = URL.createObjectURL(sheet.pages[0])
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [sheet])
  async function select(file?: File) {
    if (!file || busy) return
    setError('')
    setPublished(false)
    setRights(false)
    setSheet(undefined)
    setBusy('Preparing pages…')
    try {
      const { prepareSheet } = await import('@/lib/prepare-sheet')
      setSheet(await prepareSheet(file))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this score.')
    } finally {
      setBusy('')
    }
  }
  async function save(form: HTMLFormElement) {
    if (!sheet || busy) return
    const fields = new FormData(form)
    const data = new FormData()
    const metadata = JSON.stringify({
      title: fields.get('title'),
      composer: fields.get('composer'),
      level: fields.get('level') || undefined,
      published,
      score: sheet.score,
    })
    if (sheet.pages.reduce((n, b) => n + b.size, new Blob([metadata]).size) > uploadBytes)
      return setError('Try a smaller file or fewer pages.')
    data.set('metadata', metadata)
    if (rights) data.set('rights', 'yes')
    for (const blob of sheet.pages) data.append('page', blob, 'page.jpg')
    setBusy('Saving score…')
    setError('')
    try {
      const item = await sheetRequest<Sheet>('', {
        method: 'POST',
        headers: { 'x-piano-user': owner },
        body: data,
      })
      router.push('/scores/' + item.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your score.')
      setBusy('')
    }
  }
  return (
    <section className={styles.upload} id="sheet-upload" aria-label="Upload sheet music">
      <div className={styles.heading}>
        <h2>Upload sheet music</h2>
        <button className="icon" aria-label="Close upload" onClick={close} disabled={!!busy}>
          <X size={20} />
        </button>
      </div>
      <input
        hidden
        type="file"
        ref={input}
        accept=".pdf,.xml,.musicxml,.jpg,.jpeg,.png"
        onChange={(e) => {
          void select(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {!sheet ? (
        <button
          className={styles.drop}
          disabled={!!busy}
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            void select(e.dataTransfer.files[0])
          }}
        >
          <Upload size={24} />
          <strong>{busy || 'Choose a file or drop it here'}</strong>
          <span>PDF up to 16 pages, JPG or PNG up to 20 MB</span>
          <span>MusicXML (.xml or .musicxml) up to 4 MB, one piano part</span>
        </button>
      ) : (
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault()
            void save(e.currentTarget)
          }}
        >
          <div className={styles.preview}>
            {preview && <img src={preview} alt="First page preview" />}
            <button
              type="button"
              className="inline-link"
              disabled={!!busy}
              onClick={() => input.current?.click()}
            >
              Replace file
            </button>
          </div>
          <fieldset disabled={!!busy}>
            <label>
              Score title
              <input name="title" required maxLength={100} defaultValue={sheet.title} />
            </label>
            <div className={styles.pair}>
              <label>
                Composer / Artist
                <input name="composer" maxLength={100} placeholder="Optional" defaultValue={sheet.composer} />
              </label>
              <label>
                Playing level
                <select name="level" defaultValue="">
                  <option value="">Unspecified</option>
                  {playingLevels.map((level) => (
                    <option key={level}>{level}</option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden="true" />
              </label>
            </div>
            <p>
              {sheet.score
                ? 'MusicXML is re-engraved for playback. The layout and markings may change.'
                : 'We’ll save a flattened PDF for reading and printing. Playback requires MusicXML.'}
            </p>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={published}
                onChange={(e) => {
                  setPublished(e.target.checked)
                  setRights(false)
                }}
              />
              Publish for free in Sheet Music
            </label>
            {published ? (
              <Rights checked={rights} change={setRights} />
            ) : (
              <p>Only you can see this score. You can publish it later.</p>
            )}
            <button className="btn primary" disabled={published && !rights}>
              {busy || (published ? 'Save and publish' : 'Save to My Library')}
            </button>
          </fieldset>
        </form>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  )
}

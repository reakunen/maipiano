'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import {
  Search,
  LibraryBig,
  Heart,
  ArrowRight,
  Sparkles,
  Upload as UploadIcon,
  CirclePlay,
  Download,
  AudioLines,
  X,
  Menu,
  ChevronDown,
  Check,
  Command,
  Music2,
  ChevronRight,
} from 'lucide-react'
import { catalog, type Piece } from '@/lib/catalog'
import {
  type Store,
  type Item,
  type Upload,
  type Recording,
  pendingReview,
  accountLibrary,
  changeLibrary,
  resolveRecording,
  archive,
  readUploads,
  saveUpload,
  removeUpload,
  price,
  artwork,
  title,
} from '@/lib/library'
import { queueRecording } from '@/lib/notation'
import { Modal, Guide, UploadForm, Details } from './dialogs'
import { AccountDialog } from './account-dialog'
import { usePlayer } from './player'
import { PopularCarousel } from './popular-carousel'

const views = ['home', 'browse', 'library', 'favorites'] as const
type View = (typeof views)[number]
const levels = ['All levels', 'Beginner', 'Intermediate', 'Advanced']
const clean = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
const getView = () => views.find((v) => location.hash === '#' + v) || 'home'

function Logo() {
  return (
    <a href="#home" className="logo" aria-label="MaiPiano.com home">
      <img src="/icon.svg" width="36" height="36" alt="" />
      MaiPiano
    </a>
  )
}
function Difficulty({ piece }: { piece: Piece }) {
  return (
    <span className="level">
      <span aria-hidden="true" className="bars">
        {[1, 2, 3].map((n) => (
          <i key={n} className={levels.indexOf(piece.level) >= n ? 'lit' : ''} />
        ))}
      </span>
      {piece.level}
    </span>
  )
}

export default function Home() {
  const [view, setView] = useState<View>('home')
  const [modal, setModal] = useState<'guide' | 'upload' | 'converter' | 'account' | Item>()
  const [favorites, setFavorites] = useState<string[]>([])
  const [uploads, setUploads] = useState<Recording[]>([])
  const [store, setStore] = useState<Store>({
    mode: 'disabled',
    owned: [],
    authEnabled: false,
    user: null,
  })
  const [msg, setMsg] = useState('')
  const [returnPiece, setReturnPiece] = useState<Piece>()
  const [fresh, setFresh] = useState(false)
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState(levels[0])
  const [sort, setSort] = useState('Popular')
  const [mobile, setMobile] = useState<'menu' | 'search'>()
  const search = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const notify = useCallback((text: string) => {
    setMsg(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setMsg(''), 4200)
  }, [])
  const player = usePlayer(notify)
  function clear() {
    setQuery('')
    setMobile(undefined)
    setLevel(levels[0])
    setSort('Popular')
  }
  useEffect(() => {
    function navigate() {
      clear()
      setView(getView())
      setModal(undefined)
      window.scrollTo(0, 0)
    }
    function shortcut(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setMobile('search')
        requestAnimationFrame(() => search.current?.focus())
      }
      if (e.key === 'Escape') clear()
    }
    navigate()
    window.addEventListener('hashchange', navigate)
    window.addEventListener('keydown', shortcut)
    return () => {
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('keydown', shortcut)
    }
  }, [])

  const owner = store.user?.id
  const revisions = useRef(0)
  const identity = useRef<string | null | undefined>(undefined)
  const [syncing, setSyncing] = useState<string[]>([])
  const [failed, setFailed] = useState<Record<string, { item: Upload; file?: File }>>({})
  const [ready, setReady] = useState(false)
  const pending = useRef(new Set<string>())
  const issues = useRef(new Set<string>())
  const guestFavorites = () => {
    try {
      const list = JSON.parse(localStorage.getItem('mypiano-favorites') || '[]')
      if (Array.isArray(list)) return catalog.filter((p) => list.includes(p.id)).map((p) => p.id)
    } catch {}
    return []
  }
  useEffect(() => {
    let live = true
    let request = 0,
      initialized = false
    async function refresh() {
      const seq = ++request
      const revision = revisions.current
      const response = await fetch('/api/store', { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const data: Store = await response.json()
      if (!live || seq !== request) return
      const id = data.user?.id ?? null
      if (identity.current !== undefined && identity.current !== id) {
        location.reload()
        return
      }
      const first = !initialized
      identity.current = id
      setStore(data)
      const params = new URLSearchParams(location.search)
      const resume = catalog.find((p) => p.id === params.get('resume'))
      const piece = catalog.find((p) => p.id === params.get('purchased') || p.id === params.get('canceled'))
      if (params.has('payment_pending'))
        notify('Payment confirmation is pending. Refresh your library before trying again.')
      else if (params.has('login')) {
        setReturnPiece(resume)
        setModal('account')
        if (params.has('changed')) notify('Password changed. Sign in again.')
      } else if (resume) setModal(resume)
      else if (piece) {
        if (data.owned.includes(piece.id)) {
          setFresh(true)
          setModal(piece)
        } else
          notify(params.has('canceled') ? 'Checkout canceled.' : 'Refresh your library to confirm payment.')
      }
      for (const key of [
        'resume',
        'purchased',
        'canceled',
        'signed_in',
        'signed_out',
        'changed',
        'payment_pending',
        'login',
      ])
        params.delete(key)
      if (location.search)
        history.replaceState(
          null,
          '',
          location.pathname + (params.size ? '?' + params.toString() : '') + location.hash,
        )
      if (!first && !id) return
      if (pending.current.size || issues.current.size) return
      const results = id
        ? await accountLibrary(id)
        : { items: await readUploads(), favorites: guestFavorites() }
      if (
        !live ||
        seq !== request ||
        revisions.current !== revision ||
        pending.current.size ||
        issues.current.size
      )
        return
      initialized = true
      setFavorites(results.favorites)
      setUploads(results.items)
    }
    const load = () =>
      refresh()
        .catch(() => {
          if (live) notify('Library unavailable. Refresh to try again.')
        })
        .finally(() => {
          if (live) setReady(true)
        })
    load()
    window.addEventListener('focus', load)
    window.addEventListener('pageshow', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
      window.removeEventListener('pageshow', load)
    }
  }, [notify])

  const awaitingReview =
    uploads.some((i) => pendingReview(i.review)) ||
    !!(modal && typeof modal === 'object' && 'score' in modal && pendingReview(modal.review))
  useEffect(() => {
    if (!owner || !awaitingReview) return
    let live = true
    let checking = false
    async function check(user: string) {
      if (checking || document.hidden) return
      checking = true
      const revision = revisions.current
      try {
        const { items } = await accountLibrary(user)
        if (!live || revision !== revisions.current) return
        const byId = new Map(items.map((row) => [row.id, row]))
        setUploads((old) =>
          old.map((i) => (pendingReview(i.review) && !pending.current.has(i.id) ? (byId.get(i.id) ?? i) : i)),
        )
        if (modal && typeof modal === 'object' && 'score' in modal && pendingReview(modal.review)) {
          const row = byId.get(modal.id)
          if (!row || pending.current.has(row.id) || modal.review === row.review) return
          const updated = await resolveRecording(row)
          if (live && revision === revisions.current) setModal((prev) => (prev === modal ? updated : prev))
        }
      } catch {
        // Preserve the local preview during network interruptions.
      } finally {
        checking = false
      }
    }
    const timer = window.setInterval(() => check(owner), 10000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [owner, awaitingReview, modal])

  async function importLocal() {
    if (!owner) return 0
    const local = await readUploads()
    const existing = await accountLibrary(owner)
    let count = 0
    for (const item of local) {
      if (existing.items.some((x) => x.id === item.id)) continue
      await changeLibrary(owner, { action: 'save', item })
      count++
    }
    for (const piece of guestFavorites()) {
      if (existing.favorites.includes(piece)) continue
      await changeLibrary(owner, { action: 'favorite', piece, active: true })
      count++
    }
    const updated = await accountLibrary(owner)
    setUploads((prev) => [
      ...prev.filter((item) => issues.current.has(item.id) || pending.current.has(item.id)),
      ...updated.items.filter((item) => !issues.current.has(item.id) && !pending.current.has(item.id)),
    ])
    setFavorites(updated.favorites)
    return count
  }
  async function showRecording(item: Recording) {
    try {
      const full = await resolveRecording(item)
      open(full)
    } catch {
      notify('Could not load your score. Refresh and try again.')
    }
  }
  function open(value: typeof modal) {
    setMsg('')
    if (value && (typeof value === 'string' || value.id !== player.current?.id)) player.stop()
    setMobile(undefined)
    setFresh(false)
    setReturnPiece(undefined)
    setModal(value)
  }
  async function save(item: Upload, file?: File, reviewPCM?: ArrayBuffer) {
    player.stop()
    revisions.current++
    let record: Upload = owner ? { ...item, owner } : item
    if (pendingReview(record.review)) record = { ...record, review: undefined }
    const put = (value: Upload) =>
      setUploads((prev) =>
        [value, ...prev.filter((i) => i.id !== value.id)].sort((a, b) => b.created - a.created),
      )
    put(record)
    setFresh(true)
    setModal(record)
    if (!owner) {
      try {
        await saveUpload(record)
      } catch {
        notify('Couldn’t save locally. Download your files before closing.')
      }
      return
    }
    pending.current.add(item.id)
    issues.current.delete(item.id)
    setSyncing((prev) => [...prev, item.id])
    setFailed((prev) => {
      const next = { ...prev }
      delete next[item.id]
      return next
    })
    let saved = false
    try {
      await changeLibrary(owner, { action: 'save', item: record })
      saved = true
      if (reviewPCM) {
        try {
          await queueRecording(item.id, owner, reviewPCM)
          record = { ...record, review: 'queued' }
        } catch {
          record = { ...record, review: 'unavailable' }
          notify('Could not confirm audio review. Your local score is ready.')
        }
        put(record)
        const updated = record
        setModal((prev) => (typeof prev === 'object' && prev.id === item.id ? updated : prev))
      }
      if (file) {
        const ext = await archive(owner, item.id, file)
        const complete = { ...record, audioExt: ext }
        put(complete)
        setModal((prev) => (typeof prev === 'object' && prev.id === record.id ? complete : prev))
      }
    } catch {
      issues.current.add(item.id)
      setFailed((prev) => ({ ...prev, [item.id]: { item: record, file } }))
      notify(
        saved
          ? 'Score saved, but the recording did not sync.'
          : 'Score not synced. Retry or download a copy before leaving.',
      )
    } finally {
      revisions.current++
      pending.current.delete(item.id)
      setSyncing((prev) => prev.filter((id) => id !== item.id))
    }
  }
  async function remove(item: Upload) {
    try {
      revisions.current++
      if (owner) await changeLibrary(owner, { action: 'delete', id: item.id })
      else await removeUpload(item)
      revisions.current++
      issues.current.delete(item.id)
      setFailed((prev) => {
        const next = { ...prev }
        delete next[item.id]
        return next
      })
      setUploads((prev) => prev.filter((i) => i.id !== item.id))
      player.stop()
      open(undefined)
      notify('Transcription deleted.')
    } catch {
      notify('Could not delete the transcription.')
    }
  }
  function favorite(piece: Piece) {
    const active = favorites.includes(piece.id)
    return (
      <button
        className={'icon heart ' + (active ? 'saved' : '')}
        aria-label={(active ? 'Remove from favorites: ' : 'Save to favorites: ') + piece.title}
        aria-pressed={active}
        disabled={!ready}
        onClick={async () => {
          if (pending.current.has(piece.id)) return
          revisions.current++
          const next = active ? favorites.filter((id) => id !== piece.id) : favorites.concat(piece.id)
          setFavorites(next)
          if (owner) {
            pending.current.add(piece.id)
            try {
              await changeLibrary(owner, {
                action: 'favorite',
                piece: piece.id,
                active: !active,
              })
            } catch {
              setFavorites((prev) => (active ? prev.concat(piece.id) : prev.filter((id) => id !== piece.id)))
              notify('Could not save your favorites.')
            } finally {
              pending.current.delete(piece.id)
              revisions.current++
            }
            return
          }
          try {
            localStorage.setItem('mypiano-favorites', JSON.stringify(next))
          } catch {
            notify('Favorites will only be saved for this session.')
          }
        }}
      >
        <Heart size={19} fill={active ? 'currentColor' : 'none'} />
      </button>
    )
  }
  function card(piece: Piece) {
    const freePdf =
      piece.freeLetterPdf ?? (piece.price === 0 ? '/api/scores/' + piece.id + '?format=pdf' : null)
    return (
      <article key={piece.id} className="card">
        <div className="cover">
          <img src={artwork(piece)} alt="" />
          {freePdf && (
            <a
              className="free-pdf"
              href={freePdf}
              download
              aria-label={'Download free PDF of ' + piece.title}
            >
              <Download size={15} /> Free PDF
            </a>
          )}
          {favorite(piece)}
          {player.button(piece)}
          <span className="duration">{piece.duration}</span>
        </div>
        <div className="card-title">
          <button onClick={() => open(piece)}>{piece.title}</button>
          <strong>
            {store.owned.includes(piece.id) ? (
              <Check size={18} aria-label="Purchased" />
            ) : (
              <>
                {piece.freeLetterPdf && <small>Bundle </small>}
                {price(piece)}
              </>
            )}
          </strong>
        </div>
        <p>{piece.composer}</p>
        <Difficulty piece={piece} />
      </article>
    )
  }
  const matches = (s: string) => clean(s).includes(clean(query))
  const searching = !!clean(query)
  const home = view === 'home' && !searching
  const library = view === 'library' && !searching
  const liked = view === 'favorites' && !searching
  const pieces = catalog.filter((p) => {
    if (searching && !matches(p.title + ' ' + p.composer)) return false
    if (library && !store.owned.includes(p.id)) return false
    if (liked && !favorites.includes(p.id)) return false
    return level === levels[0] || p.level === level
  })
  if (sort === 'Price: low to high') pieces.sort((a, b) => a.price - b.price)
  if (sort === 'Price: high to low') pieces.sort((a, b) => b.price - a.price)
  if (sort === 'Title A–Z') pieces.sort((a, b) => a.title.localeCompare(b.title))
  const results = uploads.filter((i) => matches(title(i)))
  const toast = msg ? (
    <div className="toast" role="status">
      {msg}
    </div>
  ) : null
  return (
    <>
      <header>
        <div
          className="wrap top"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('a')) clear()
          }}
        >
          <Logo />
          <nav className={mobile === 'menu' ? 'expanded' : ''}>
            <a className={home ? 'active' : ''} href="#home">
              Home
            </a>
            <a className={view === 'browse' || searching ? 'active' : ''} href="#browse">
              Sheet Music
            </a>
            <button onClick={() => open('upload')}>
              <Sparkles size={17} />
              Transcribe
            </button>
            <a className="compact" href="#favorites">
              Favorites
            </a>
            <a className="compact" href="#library">
              My Library
            </a>
          </nav>
          <div className="tools">
            <label className={'search ' + (mobile === 'search' ? 'expanded' : '')}>
              <Search size={18} />
              <input
                ref={search}
                placeholder="Search sheet music"
                value={query}
                aria-label="Search sheet music"
                onChange={(e) => {
                  setQuery(e.target.value)
                  setLevel(levels[0])
                  window.scrollTo(0, 0)
                }}
              />
              {query ? (
                <button
                  className="icon"
                  onClick={() => {
                    setQuery('')
                    search.current?.focus()
                  }}
                  aria-label="Clear search"
                >
                  <X size={16} />
                </button>
              ) : (
                <kbd>
                  <Command size={12} />K
                </kbd>
              )}
            </label>
            <button
              className="compact icon"
              aria-label="Toggle search"
              onClick={() => {
                setMobile(mobile === 'search' ? undefined : 'search')
                if (mobile === 'search') setQuery('')
                else requestAnimationFrame(() => search.current?.focus())
              }}
            >
              {mobile === 'search' ? <X /> : <Search size={22} />}
            </button>
            <a className={'icon ' + (liked ? 'selected' : '')} href="#favorites" aria-label="Favorites">
              <Heart size={22} fill={liked ? 'currentColor' : 'none'} />
            </a>
            <a href="#library" className={'library ' + (library ? 'selected' : '')}>
              <LibraryBig size={21} />
              My Library
            </a>
            <button
              className={store.user ? 'account-link avatar' : 'account-link'}
              disabled={!ready}
              onClick={() => open('account')}
              aria-label={store.user ? 'Your account' : 'Sign in'}
            >
              {store.user ? (store.user.name || store.user.email)[0]?.toUpperCase() || 'M' : 'Sign in'}
            </button>
            <button
              className="icon compact"
              aria-label="Toggle menu"
              onClick={() => setMobile(mobile === 'menu' ? undefined : 'menu')}
            >
              {mobile === 'menu' ? <X /> : <Menu />}
            </button>
          </div>
        </div>
      </header>
      <main className="wrap" onClick={() => setMobile(undefined)}>
        {home ? (
          <>
            <section className="hero">
              <div className="copy">
                <div className="eyebrow">
                  <Sparkles size={17} fill="currentColor" />
                  AI-powered transcription
                </div>
                <h1>
                  Turn audio into
                  <br />
                  <em>piano sheet music</em>
                </h1>
                <p>
                  Upload a recording and turn it into a printable PDF.
                  <br className="wide" /> Preview the score or edit it with MusicXML.
                </p>
                <div className="actions">
                  <button className="btn primary" onClick={() => open('upload')}>
                    <UploadIcon size={19} />
                    Upload audio
                  </button>
                  <button className="btn secondary" onClick={() => open('guide')}>
                    <CirclePlay size={20} />
                    How it works
                  </button>
                </div>
              </div>
            </section>
            <PopularCarousel>{catalog.map(card)}</PopularCarousel>
          </>
        ) : (
          <>
            <section className="collection">
              <div className="section-top">
                <h1>
                  {searching
                    ? 'Search results'
                    : library
                      ? 'My Library'
                      : liked
                        ? 'Favorites'
                        : 'Sheet Music'}
                </h1>
                {library && (
                  <button className="btn primary" onClick={() => open('upload')}>
                    <UploadIcon size={18} />
                    Upload audio
                  </button>
                )}
              </div>
              {library && (
                <p className="identity">
                  {store.user ? (
                    <>
                      Signed in as {store.user.email}{' '}
                      <button onClick={() => open('account')}>Manage account</button>
                    </>
                  ) : (
                    <>
                      Guest library · Saved in this browser.{' '}
                      <button onClick={() => open('account')}>Sign in to sync</button>
                    </>
                  )}
                </p>
              )}
              {(library || (searching && results.length > 0)) && (
                <>
                  <h2>Transcriptions</h2>
                  {results.length ? (
                    <div className="personal">
                      {results.map((i) => (
                        <div key={i.id}>
                          <AudioLines size={24} />
                          <button className="record" onClick={() => showRecording(i)}>
                            {title(i)}
                            <small>
                              {new Date(i.created).toLocaleDateString()} ·{' '}
                              {'remote' in i ? i.bpm : i.score.bpm} BPM{' '}
                              {failed[i.id]
                                ? ' · Sync incomplete'
                                : syncing.includes(i.id)
                                  ? ' · Saving…'
                                  : i.review === 'queued'
                                    ? ' · Review queued'
                                    : i.review === 'processing'
                                      ? ' · Reviewing'
                                      : i.review === 'applied'
                                        ? ' · Reviewed'
                                        : i.review === 'unavailable'
                                          ? ' · Review unavailable'
                                          : i.audioExt
                                            ? ' · Original audio'
                                            : ''}
                            </small>
                          </button>
                          {player.button(i)}
                          <button
                            className="icon"
                            aria-label={'View ' + title(i)}
                            onClick={() => showRecording(i)}
                          >
                            <ChevronRight size={20} />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="empty">
                      <AudioLines />
                      <p>Upload a recording to create your first score.</p>
                      <button className="inline-link" onClick={() => open('upload')}>
                        Transcribe audio <ArrowRight size={16} />
                      </button>
                    </div>
                  )}
                  <h2>{library ? 'Purchased sheet music' : 'Sheet music'}</h2>
                </>
              )}
              {!library && (
                <div className="filters">
                  <div>
                    {levels.map((name) => (
                      <button key={name} aria-pressed={name === level} onClick={() => setLevel(name)}>
                        {name}
                      </button>
                    ))}
                  </div>
                  <label>
                    <select value={sort} aria-label="Sort music" onChange={(e) => setSort(e.target.value)}>
                      {['Popular', 'Price: low to high', 'Price: high to low', 'Title A–Z'].map((option) => (
                        <option key={option}>{option}</option>
                      ))}
                    </select>
                    <ChevronDown size={16} />
                  </label>
                </div>
              )}
              {pieces.length ? (
                <div className="grid">{pieces.map(card)}</div>
              ) : (
                <div className="empty">
                  {liked ? <Heart /> : <Music2 />}
                  <p>
                    {library
                      ? 'Your purchases will appear here.'
                      : liked && !favorites.length
                        ? 'Tap the heart on a piece to save it here.'
                        : 'No matching pieces. Try a different title, composer, or level.'}
                  </p>
                  <a href="#browse" onClick={clear} className="inline-link">
                    Browse all sheet music <ArrowRight size={16} />
                  </a>
                </div>
              )}
            </section>
          </>
        )}
      </main>
      <footer>
        <div className="wrap">
          <span>© 2026 MaiPiano.com</span>
          <a href="#browse">Sheet Music</a>
          <button onClick={() => open('guide')}>How it works</button>
          <a href="#library">My Library</a>
          <button onClick={() => open('converter')}>MP3 converter</button>
          <a href="/credits.txt" target="_blank" rel="noreferrer">
            Credits
          </a>
        </div>
      </footer>
      {player.player}
      {modal ? (
        <Modal close={() => open(undefined)}>
          {modal === 'account' ? (
            <AccountDialog
              store={store}
              importLocal={importLocal}
              close={() => open(returnPiece)}
              piece={returnPiece}
              onName={(name) =>
                setStore((prev) => (prev.user ? { ...prev, user: { ...prev.user, name } } : prev))
              }
            />
          ) : modal === 'guide' ? (
            <Guide start={() => open('upload')} />
          ) : modal === 'upload' || modal === 'converter' ? (
            <UploadForm
              converter={modal === 'converter'}
              complete={save}
              owner={owner}
              audioReview={store.audioReview}
              queuedReview={store.queuedReview}
              notify={notify}
            />
          ) : (
            <Details
              item={modal}
              signIn={() => {
                if (!('score' in modal)) {
                  open('account')
                  setReturnPiece(modal)
                }
              }}
              store={store}
              play={player.button(modal, true)}
              favorite={'score' in modal ? null : favorite(modal)}
              onDelete={remove}
              onUpdate={save}
              syncing={syncing.includes(modal.id)}
              retry={failed[modal.id] ? () => save(failed[modal.id].item, failed[modal.id].file) : undefined}
              fresh={fresh}
            />
          )}
          {toast}
        </Modal>
      ) : (
        toast
      )}
    </>
  )
}

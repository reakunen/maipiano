'use client'

import dynamic from 'next/dynamic'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState, useRef, useCallback, type ReactNode } from 'react'
import { Search, LibraryBig, Heart, Sparkles, Download, X, Menu, Check, UserRound } from 'lucide-react'
import { catalog, type Piece } from '@/lib/catalog'
import {
  type Store,
  type Upload,
  type Recording,
  pendingReview,
  accountLibrary,
  setFavorite,
  changeLibrary,
  resolveRecording,
  archive,
  readUploads,
  price,
  sheetPreview,
} from '@/lib/library'
import {
  checkTranscription,
  clearDraft,
  expireDrafts,
  restoreDraft,
  storeDraft,
  type Draft,
} from '@/lib/transcription-checkout'
import { queueRecording } from '@/lib/notation'
import { Modal, UploadForm, Details } from './dialogs'
import { AccountDialog } from './account-dialog'
import { Avatar } from './avatar'
import type { AvatarId } from '@/lib/avatars'
import { usePlayer } from './player'
import { ShopContext, levels, type Dialog } from './shop-context'
import { CatalogSearch } from './catalog-search'
import { Converter } from './converter'
import { useTheme } from './theme'
import { Copyright } from './copyright'

const ScoreEditor = dynamic(() => import('./score-editor'))
const compactCount = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

// Fragments don't reach the server. Translate old bookmarks once in the browser.
const oldBookmarks = new Map([
  ['#home', '/'],
  ['#browse', '/browse'],
  ['#library', '/library'],
  ['#favorites', '/favorites'],
])
function upgradeBookmark() {
  const path = oldBookmarks.get(location.hash)
  if (!path) return false
  if (path === location.pathname) {
    history.replaceState(null, '', path + location.search)
    return false
  }
  location.replace(path + location.search)
  return true
}

function Logo() {
  return (
    <Link href="/" className="logo" aria-label="MaiPiano.com home">
      <img src="/icon.svg" width="36" height="36" alt="" />
      MaiPiano
    </Link>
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

export function Storefront({
  children,
  initialAvatar,
}: {
  children: ReactNode
  initialAvatar: AvatarId | 'loading' | null
}) {
  const pathname = usePathname()
  const router = useRouter()
  const theme = useTheme()
  const [editorSource, setEditorSource] = useState<Upload>()
  const [modal, setModal] = useState<Dialog>()
  const [favorites, setFavorites] = useState<string[]>([])
  const [likes, setLikes] = useState<Record<string, number>>({})
  const [uploads, setUploads] = useState<Recording[]>([])
  const [store, setStore] = useState<Store>({
    mode: 'disabled',
    owned: [],
    authEnabled: false,
    user: null,
  })
  const [msg, setMsg] = useState('')
  const [returnPiece, setReturnPiece] = useState<Piece>()
  const [resumeUpload, setResumeUpload] = useState(false)
  const [draft, setDraft] = useState<Draft>()
  const [formKey, resetForm] = useState(0)
  const [fresh, setFresh] = useState(false)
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
    setMobile(undefined)
    setLevel(levels[0])
    setSort('Popular')
  }
  const previousPath = useRef(pathname)
  useEffect(() => {
    if (!pathname.startsWith('/scores/') && !previousPath.current.startsWith('/scores/')) clear()
    const catalogRoute = (path: string) => path === '/' || path === '/browse'
    if (!catalogRoute(pathname) || !catalogRoute(previousPath.current)) player.stop()
    previousPath.current = pathname
    setMobile(undefined)
    setModal(undefined)
  }, [pathname])

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setMobile('search')
        requestAnimationFrame(() => search.current?.focus())
      }
      if (e.key === 'Escape') clear()
    }
    window.addEventListener('hashchange', upgradeBookmark)
    window.addEventListener('keydown', shortcut)
    return () => {
      window.removeEventListener('hashchange', upgradeBookmark)
      window.removeEventListener('keydown', shortcut)
    }
  }, [])

  const owner = store.user?.id
  const revisions = useRef(0)
  const identity = useRef<string | null | undefined>(undefined)
  const [syncing, setSyncing] = useState<string[]>([])
  const [failed, setFailed] = useState<
    Record<string, { item: Upload; file?: File; generated: boolean; pcm?: ArrayBuffer }>
  >({})
  const [ready, setReady] = useState(false)
  const [preview, setPreview] = useState(initialAvatar)
  const accountStatus = preview === null ? null : ready ? 'unavailable' : 'loading'
  const avatar = store.user?.avatar ?? (preview === 'loading' ? null : preview)
  const accountLabel = avatar
    ? 'Your account'
    : accountStatus === 'loading'
      ? 'Loading account'
      : accountStatus
        ? 'Account unavailable'
        : 'Sign in'
  const pending = useRef(new Set<string>())
  const issues = useRef(new Set<string>())
  const deviceFavorites = () => {
    try {
      const list = JSON.parse(localStorage.getItem('mypiano-favorites') || '[]')
      if (Array.isArray(list)) return catalog.filter((p) => list.includes(p.id)).map((p) => p.id)
    } catch {}
    return []
  }
  useEffect(() => {
    if (upgradeBookmark()) return
    void expireDrafts().catch(() => {})
    let live = true
    let request = 0,
      initialized = false
    async function refresh(seq: number) {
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
      setPreview(null)
      const params = new URLSearchParams(location.search)
      let destination: string | undefined
      const resume = catalog.find((p) => p.id === params.get('resume'))
      const piece = catalog.find((p) => p.id === params.get('purchased') || p.id === params.get('canceled'))
      if (params.has('upload') || params.get('resume') === 'upload') {
        setResumeUpload(!id)
        if (id) {
          const returning = params.get('upload')
          const restored = await restoreDraft(returning === '1' ? 'converter' : id).catch(() => undefined)
          if (!live || seq !== request) return
          setDraft(restored)
          if (returning === 'paid') {
            if (restored?.digest) {
              const status = await checkTranscription(id, restored.digest, false).catch(() => undefined)
              if (!live || seq !== request) return
              if (status && 'id' in status) setDraft({ ...restored, confirmed: true })
              else notify('Choose Create sheet music to check your payment status.')
            } else notify('Select the same file to check your purchase and continue.')
          } else if (returning === 'canceled') notify('Checkout canceled.')
          destination = '/transcribe'
        } else setModal('account')
      } else if (params.has('payment_pending'))
        notify('Payment confirmation is pending. Refresh your library before trying again.')
      else if (params.has('login')) {
        setReturnPiece(resume)
        setModal('account')
        if (params.has('changed')) notify('Password changed. Sign in again.')
      } else if (resume) destination = '/scores/' + resume.id
      else if (piece) {
        destination = '/scores/' + piece.id
        if (data.owned.includes(piece.id)) {
          notify('Your score is ready.')
        } else
          notify(params.has('canceled') ? 'Checkout canceled.' : 'Refresh your library to confirm payment.')
      }
      const previousParams = params.toString()
      for (const key of [
        'upload',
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
      if (destination) router.replace(destination)
      else if (params.toString() !== previousParams)
        history.replaceState(
          null,
          '',
          location.pathname + (params.size ? '?' + params.toString() : '') + location.hash,
        )
      if (!id) {
        void fetch('/api/likes', { cache: 'no-store' })
          .then(async (response) => {
            if (!response.ok) return
            const counts = await response.json()
            if (live && seq === request) setLikes(counts)
          })
          .catch(() => {})
        if (!first) return
      }
      if (pending.current.size || issues.current.size) return
      const results = id ? await accountLibrary(id) : { items: [], favorites: [], likes: undefined }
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
      if (results.likes) setLikes(results.likes)
      setUploads(results.items)
    }
    const load = () => {
      const seq = ++request
      void refresh(seq)
        .catch(() => {
          if (live && seq === request) notify('Library unavailable. Refresh to try again.')
        })
        .finally(() => {
          if (live && seq === request) setReady(true)
        })
    }
    load()
    window.addEventListener('focus', load)
    window.addEventListener('pageshow', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
      window.removeEventListener('pageshow', load)
    }
  }, [notify, router])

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
      await changeLibrary(owner, { action: 'import', item })
      count++
    }
    for (const piece of deviceFavorites()) {
      if (existing.favorites.includes(piece)) continue
      await setFavorite(owner, piece, true)
      count++
    }
    const updated = await accountLibrary(owner)
    setUploads((prev) => [
      ...prev.filter((item) => issues.current.has(item.id) || pending.current.has(item.id)),
      ...updated.items.filter((item) => !issues.current.has(item.id) && !pending.current.has(item.id)),
    ])
    setFavorites(updated.favorites)
    if (updated.likes) setLikes(updated.likes)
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
    if (resumeUpload && modal === 'account') void clearDraft().catch(() => {})
    setMsg('')
    setEditorSource(undefined)
    if (value && (typeof value === 'string' || value.id !== player.current?.id)) player.stop()
    setMobile(undefined)
    setFresh(false)
    setReturnPiece(undefined)
    setDraft(undefined)
    const loginRequired = value === 'editor' && !owner
    setResumeUpload(false)
    setModal(loginRequired ? 'account' : value)
  }
  async function signInToTranscribe(settings: Draft) {
    open('account')
    setResumeUpload(true)
    try {
      await storeDraft('converter', settings)
    } catch {
      notify('Select your file again after signing in.')
    }
  }
  async function save(item: Upload, file?: File, reviewPCM?: ArrayBuffer, generated = false) {
    if (!owner) return open('account')
    player.stop()
    revisions.current++
    let record: Upload = { ...item, owner }
    if (pendingReview(record.review)) record = { ...record, review: undefined }
    const put = (value: Upload) =>
      setUploads((prev) =>
        [value, ...prev.filter((i) => i.id !== value.id)].sort((a, b) => b.created - a.created),
      )
    put(record)
    setFresh(true)
    setDraft(undefined)
    setEditorSource(undefined)
    setModal(record)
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
      await changeLibrary(owner, { action: generated ? 'save' : 'import', item: record })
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
      setFailed((prev) => ({
        ...prev,
        [item.id]: { item: record, file, generated, pcm: saved ? undefined : reviewPCM },
      }))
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
      if (!owner) return open('account')
      await changeLibrary(owner, { action: 'delete', id: item.id })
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
  function favorite(piece: Piece, label = false) {
    const active = favorites.includes(piece.id)
    const count = likes[piece.id]
    const description =
      count === undefined ? undefined : count.toLocaleString('en-US') + (count === 1 ? ' like' : ' likes')
    function showCount(value: number) {
      setLikes((prev) => ({ ...prev, [piece.id]: value }))
    }
    return (
      <button
        className={label ? 'btn secondary' : 'icon heart ' + (active ? 'saved' : '')}
        aria-label={(active ? 'Remove from favorites: ' : 'Save to favorites: ') + piece.title}
        aria-pressed={active}
        aria-description={description}
        title={description}
        disabled={!ready || !!accountStatus}
        onClick={async () => {
          if (!owner) return open('account')
          if (pending.current.has(piece.id)) return
          revisions.current++
          const next = active ? favorites.filter((id) => id !== piece.id) : favorites.concat(piece.id)
          setFavorites(next)
          if (count !== undefined) showCount(Math.max(0, count + (active ? -1 : 1)))
          pending.current.add(piece.id)
          try {
            const result = await setFavorite(owner, piece.id, !active)
            if (result.count !== undefined) showCount(result.count)
          } catch {
            if (count !== undefined) showCount(count)
            setFavorites((prev) => (active ? prev.concat(piece.id) : prev.filter((id) => id !== piece.id)))
            notify('Could not save your favorites.')
          } finally {
            pending.current.delete(piece.id)
            revisions.current++
          }
        }}
      >
        <Heart size={19} fill={active ? 'currentColor' : 'none'} />
        {label && (active ? 'Saved' : 'Save score')}
        {count !== undefined && <span className="like-count">{compactCount.format(count)}</span>}
      </button>
    )
  }
  function card(piece: Piece) {
    const freePdf =
      piece.freeLetterPdf ?? (piece.price === 0 ? '/api/scores/' + piece.id + '?format=pdf' : null)
    return (
      <article key={piece.id} className="card">
        <div className="cover">
          <img src={sheetPreview(piece)} alt="" />
          <div className="cover-controls">
            {player.button(piece)}
            <span className="duration">{piece.duration}</span>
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
          </div>
        </div>
        <div className="card-title">
          <Link href={'/scores/' + piece.id} draggable={false}>
            {piece.title}
          </Link>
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
  const home = pathname === '/'
  const scorePage = pathname.startsWith('/scores/')
  const library = pathname === '/library' || pathname === '/favorites'
  const toast = msg ? (
    <div className="toast" role="status">
      {msg}
    </div>
  ) : null
  return (
    <>
      <header className={scorePage ? 'reader-header' : undefined}>
        <div
          className="wrap top"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('a')) clear()
          }}
        >
          <Logo />
          <nav className={mobile === 'menu' ? 'expanded' : ''}>
            <Link className={home ? 'active' : ''} href="/">
              Home
            </Link>
            <Link className={pathname === '/browse' || scorePage ? 'active' : ''} href="/browse">
              Sheet Music
            </Link>
            <Link
              className={pathname === '/transcribe' ? 'transcribe-link active' : 'transcribe-link'}
              href="/transcribe"
            >
              <Sparkles size={17} />
              Transcribe
            </Link>
            <Link className="compact" href="/library">
              My Library
            </Link>
            <button className="compact mobile-account" disabled={!ready} onClick={() => open('account')}>
              {avatar ? <Avatar id={avatar} /> : <UserRound size={17} />}
              {accountLabel}
            </button>
          </nav>
          <div className="tools">
            <CatalogSearch
              input={search}
              expanded={mobile === 'search'}
              owner={ready && !accountStatus ? (owner ?? null) : undefined}
              onNavigate={clear}
            />
            <button
              className="compact icon"
              aria-label="Toggle search"
              aria-expanded={mobile === 'search'}
              onClick={() => {
                setMobile(mobile === 'search' ? undefined : 'search')
                if (mobile !== 'search') requestAnimationFrame(() => search.current?.focus())
              }}
            >
              {mobile === 'search' ? <X /> : <Search size={22} />}
            </button>
            <Link href="/library" className={'library ' + (library ? 'selected' : '')}>
              <LibraryBig size={21} />
              My Library
            </Link>
            <button
              className={avatar || accountStatus ? 'account-link avatar' : 'account-link'}
              disabled={!ready}
              onClick={() => open('account')}
              aria-label={accountLabel}
            >
              {avatar ? <Avatar id={avatar} eager /> : accountStatus ? <UserRound size={19} /> : 'Sign in'}
            </button>
            <button
              className="icon compact"
              aria-label="Toggle menu"
              aria-expanded={mobile === 'menu'}
              onClick={() => setMobile(mobile === 'menu' ? undefined : 'menu')}
            >
              {mobile === 'menu' ? <X /> : <Menu />}
            </button>
          </div>
        </div>
      </header>
      <main className={scorePage ? 'score-main' : 'wrap'} onClick={() => setMobile(undefined)}>
        <ShopContext.Provider
          value={{
            open,
            card,
            transcription: ready ? (
              <UploadForm
                key={formKey}
                draft={draft}
                signIn={signInToTranscribe}
                existing={(item) => {
                  open(item)
                  resetForm((key) => key + 1)
                }}
                complete={(item, file, pcm) => {
                  if (owner) {
                    void save(item, file, pcm, true)
                    resetForm((key) => key + 1)
                  }
                }}
                owner={owner}
                audioReview={store.audioReview}
                queuedReview={store.queuedReview}
                notify={notify}
              />
            ) : (
              <p role="status">Loading your settings…</p>
            ),
            player,
            favorite,
            ready,
            signInToBuy: (piece) => {
              open('account')
              setReturnPiece(piece)
            },
            store,
            accountStatus,
            uploads,
            favorites,
            showRecording,
            syncing,
            failed,
            play: player.button,
            level,
            setLevel,
            sort,
            setSort,
            clear,
          }}
        >
          {children}
        </ShopContext.Provider>
      </main>
      <footer>
        <div className="wrap">
          <Copyright />
          <Link href="/browse" onClick={clear}>
            Sheet Music
          </Link>
          <Link href="/library" onClick={clear}>
            My Library
          </Link>
          <button onClick={() => open('converter')}>MP3 converter</button>
          <a href="/credits.txt" target="_blank" rel="noreferrer">
            Credits
          </a>
          {theme.selector}
        </div>
      </footer>
      {(home || pathname === '/browse') && player.player}
      {modal === 'editor' ? (
        <ScoreEditor source={editorSource} close={() => open(editorSource)} save={save} />
      ) : modal ? (
        <Modal close={() => open(undefined)}>
          {modal === 'account' ? (
            <AccountDialog
              store={store}
              importLocal={importLocal}
              piece={returnPiece}
              appearance={theme.appearance}
              transcribe={resumeUpload}
              onProfile={(change) =>
                setStore((prev) => (prev.user ? { ...prev, user: { ...prev.user, ...change } } : prev))
              }
            />
          ) : modal === 'converter' ? (
            <Converter
              initialLink=""
              onUse={(file, reference) => {
                const next = { file, reference: reference ?? '', backup: false, review: false }
                if (!owner) return void signInToTranscribe(next)
                open(undefined)
                setDraft(next)
                resetForm((key) => key + 1)
                router.push('/transcribe')
              }}
            />
          ) : (
            <Details
              item={modal}
              play={player.button(modal, true)}
              onDelete={remove}
              edit={(item) => {
                open('editor')
                setEditorSource(item)
              }}
              onUpdate={save}
              syncing={syncing.includes(modal.id)}
              retry={
                failed[modal.id]
                  ? () =>
                      save(
                        failed[modal.id].item,
                        failed[modal.id].file,
                        failed[modal.id].pcm,
                        failed[modal.id].generated,
                      )
                  : undefined
              }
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

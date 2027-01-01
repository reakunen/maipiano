'use client'

import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState, useRef, useCallback, type ReactNode } from 'react'
import { Search, Heart, X, Menu, Check, UserRound } from 'lucide-react'
import { catalog, type Piece } from '@/lib/catalog'
import {
  type Store,
  type Upload,
  type Recording,
  pendingReview,
  accountFavorites,
  accountLibrary,
  recordingSummary,
  setFavorite,
  changeLibrary,
  price,
  sheetPreview,
} from '@/lib/library'
import { clearDraft, expireDrafts, restoreDraft, storeDraft, type Draft } from '@/lib/transcription-checkout'
import { queueRecording, type ReviewAudio } from '@/lib/notation'
import { Modal, UploadForm } from './dialogs'
import { AccountDialog } from './account-dialog'
import { Avatar } from './avatar'
import type { AvatarId } from '@/lib/avatars'
import { usePlayer } from './player'
import { SettingsSkeleton, SheetSkeleton } from './skeletons'
import { Difficulty } from './difficulty'
import { ShopContext, levels } from './shop-context'
import { CatalogSearch } from './catalog-search'
import { useTheme } from './theme'
import { Copyright } from './copyright'

const compactCount = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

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

function ScoreThumbnail({ src }: { src: string }) {
  const [pending, setPending] = useState(true)
  // A cached thumbnail can finish before React attaches the load listener.
  const loaded = useCallback((node: HTMLImageElement | null) => {
    if (node?.complete) setPending(false)
  }, [])
  return (
    <div className="score-thumbnail" aria-busy={pending}>
      {pending && <SheetSkeleton />}
      <img ref={loaded} src={src} alt="" onLoad={() => setPending(false)} onError={() => setPending(false)} />
    </div>
  )
}

function Logo() {
  return (
    <Link href="/" className="logo" aria-label="MaiPiano.com home">
      <img src="/icon.svg" width="36" height="36" alt="" />
      maipiano
    </Link>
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
  const scorePage = pathname.startsWith('/scores/')
  const libraryScore = pathname.startsWith('/library/')
  const theme = useTheme()
  const editorPage = pathname === '/editor'
  const params = useSearchParams()
  const scoreId = libraryScore ? pathname.slice('/library/'.length) : editorPage ? params.get('score') : null
  const catalogScore = scorePage && catalog.some((piece) => pathname === '/scores/' + piece.id)
  const libraryView =
    pathname === '/library'
      ? 'list'
      : pathname === '/favorites' || catalogScore
        ? 'favorites'
        : scoreId
          ? 'score/' + scoreId
          : null
  const [accountOpen, setAccountOpen] = useState(false)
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
  const [converterDraft, setConverterDraft] = useState<Draft>()
  const [draft, setDraft] = useState<Draft>()
  const [formKey, resetForm] = useState(0)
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
    if (previousPath.current === '/mp3-converter') setConverterDraft(undefined)
    previousPath.current = pathname
    setMobile(undefined)
    setAccountOpen(false)
  }, [pathname])

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (!search.current || document.querySelector('dialog[open]')) return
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
    Record<string, { item: Upload; generated: boolean; pcm?: ReviewAudio }>
  >({})
  const [accountReady, setAccountReady] = useState(false)
  const [libraryState, setLibraryState] = useState<{ view: string; failed: boolean }>()
  const loaded = libraryState?.view === libraryView
  const hasScore = !!scoreId && uploads.some((item) => item.id === scoreId)
  const ready = accountReady && (!owner || !libraryView || loaded || hasScore)
  const libraryUnavailable = loaded && libraryState.failed && !hasScore
  // Sign-in, converter and Stripe handoffs seed the form once. After that
  // the editable draft is authoritative, including on client navigation.
  useEffect(() => {
    if (ready && pathname === '/transcribe' && draft) setDraft(undefined)
  }, [ready, pathname, draft])
  const [preview, setPreview] = useState(initialAvatar)
  const accountStatus = preview === null ? null : accountReady ? 'unavailable' : 'loading'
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
  useEffect(() => {
    if (!scorePage) return
    let request: AbortController | undefined
    function loadCounts() {
      if (pending.current.size) return
      request?.abort()
      request = new AbortController()
      const { signal } = request
      const revision = revisions.current
      void fetch('/api/likes', { cache: 'no-store', signal })
        .then(async (response) => {
          if (!response.ok) return
          const counts = await response.json()
          if (!signal.aborted && revision === revisions.current) setLikes(counts)
        })
        .catch(() => {})
    }
    loadCounts()
    window.addEventListener('focus', loadCounts)
    return () => {
      request?.abort()
      window.removeEventListener('focus', loadCounts)
    }
  }, [scorePage])

  useEffect(() => {
    if (upgradeBookmark()) return
    void expireDrafts().catch(() => {})
    let live = true
    let request = 0
    async function refresh(seq: number) {
      const response = await fetch('/api/store', { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const data: Store = await response.json()
      if (!live || seq !== request) return
      const id = data.user?.id ?? null
      if (identity.current !== undefined && identity.current !== id) {
        location.reload()
        return
      }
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
          if (returning === 'canceled') notify('Checkout canceled.')
          destination = '/transcribe'
        } else setAccountOpen(true)
      } else if (params.has('payment_pending'))
        notify('Payment confirmation is pending. Refresh your library before trying again.')
      else if (params.has('login')) {
        setReturnPiece(resume)
        setAccountOpen(true)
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
    }
    const load = () => {
      const seq = ++request
      void refresh(seq)
        .catch(() => {
          if (!live || seq !== request) return
          if (identity.current === undefined) setPreview((avatar) => avatar ?? 'loading')
          notify('Account unavailable. Refresh to try again.')
        })
        .finally(() => {
          if (live && seq === request) setAccountReady(true)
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

  // Account checks also run when a download dialog closes. Only the current
  // view may request private data, and leaving it cancels paginated reads.
  useEffect(() => {
    if (!owner || !libraryView) return
    const controller = new AbortController()
    const { signal } = controller
    const revision = revisions.current
    const current = () => !signal.aborted && revision === revisions.current
    async function load(user: string) {
      if (libraryView === 'list') {
        const result = await accountLibrary(user, signal)
        if (!current()) return
        if (!pending.current.size) setFavorites(result.favorites)
        setUploads((previous) => {
          const keep = (id: string) => pending.current.has(id) || issues.current.has(id)
          return [
            ...previous.filter((item) => keep(item.id)),
            ...result.items.filter((item) => !keep(item.id)),
          ]
        })
      } else if (libraryView === 'favorites') {
        const saved = await accountFavorites(user, signal)
        if (current() && !pending.current.size) setFavorites(saved)
      } else if (scoreId && !pending.current.has(scoreId) && !issues.current.has(scoreId)) {
        const row = await recordingSummary(user, scoreId, signal)
        if (!current()) return
        setUploads((previous) => {
          const rest = previous.filter((item) => item.id !== scoreId)
          return row ? [row, ...rest] : rest
        })
      }
    }
    void load(owner).then(
      () => {
        if (!signal.aborted) setLibraryState({ view: libraryView, failed: false })
      },
      () => {
        if (signal.aborted) return
        setLibraryState((previous) =>
          previous?.view === libraryView ? previous : { view: libraryView, failed: true },
        )
        notify('Library unavailable. Refresh to try again.')
      },
    )
    return () => controller.abort()
  }, [owner, store.user, libraryView, scoreId, notify])

  const reviewId = libraryScore ? scoreId : pathname === '/transcribe/generating' ? params.get('score') : null
  const pendingIds = uploads
    .filter((item) => (libraryView === 'list' || item.id === reviewId) && pendingReview(item.review))
    .map((item) => item.id)
    .join(',')
  useEffect(() => {
    if (!owner || !pendingIds) return
    const ids = pendingIds.split(',')
    const controller = new AbortController()
    const { signal } = controller
    let checking = false
    async function check(user: string) {
      if (checking || document.hidden || signal.aborted) return
      checking = true
      const revision = revisions.current
      try {
        const items = await Promise.all(ids.map((id) => recordingSummary(user, id, signal)))
        if (signal.aborted || revision !== revisions.current) return
        const byId = new Map(ids.map((id, index) => [id, items[index]]))
        setUploads((old) =>
          old.flatMap((i) =>
            byId.has(i.id) && pendingReview(i.review) && !pending.current.has(i.id)
              ? (byId.get(i.id) ?? [])
              : i,
          ),
        )
      } catch {
        // Preserve the local preview during network interruptions.
      } finally {
        checking = false
      }
    }
    const timer = window.setInterval(() => check(owner), 10000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [owner, pendingIds])

  function recordingControls(item: Upload) {
    const problem = failed[item.id]
    return {
      edit: (record: Upload) => {
        const path = '/editor?score=' + encodeURIComponent(record.id)
        // A document boundary protects drafts on browser Back via beforeunload.
        // Stay in the current tab's React tree while local changes are still syncing.
        if (pending.current.size || issues.current.size) router.push(path)
        else location.assign(path)
      },
      onDelete: remove,
      syncing: syncing.includes(item.id),
      retry: problem ? () => save(problem.item, problem.pcm, problem.generated) : undefined,
    }
  }
  function showAccount(visible: boolean) {
    if (resumeUpload && accountOpen) void clearDraft().catch(() => {})
    setMsg('')
    if (visible) player.stop()
    setMobile(undefined)
    setReturnPiece(undefined)
    setDraft(undefined)
    setResumeUpload(false)
    setAccountOpen(visible)
  }
  async function signInToTranscribe(settings: Draft) {
    showAccount(true)
    setResumeUpload(true)
    try {
      await storeDraft('converter', settings)
    } catch {
      notify('Select your file again after signing in.')
    }
  }
  function put(value: Upload) {
    setUploads((prev) =>
      [value, ...prev.filter((i) => i.id !== value.id)].sort((a, b) => b.created - a.created),
    )
  }
  async function save(item: Upload, reviewPCM?: ReviewAudio, generated = false) {
    if (!owner) return showAccount(true)
    player.stop()
    revisions.current++
    let record: Upload = { ...item, owner }
    if (pendingReview(record.review)) record = { ...record, review: undefined }
    put(record)
    setDraft(undefined)
    if (libraryScore || editorPage) {
      setAccountOpen(false)
      const path = '/library/' + encodeURIComponent(item.id)
      if (editorPage) router.replace(path)
      else if (pathname !== path) router.push(path)
    }
    pending.current.add(item.id)
    issues.current.delete(item.id)
    setSyncing((prev) => [...prev, item.id])
    setFailed((prev) => {
      const next = { ...prev }
      delete next[item.id]
      return next
    })
    try {
      const { rating } = await changeLibrary(owner, {
        action: generated ? 'save' : 'import',
        final: generated && !reviewPCM,
        item: record,
      })
      if (rating) put({ ...record, rating })
      if (reviewPCM) {
        try {
          await queueRecording(item.id, owner, reviewPCM)
          record = { ...record, review: 'queued' }
        } catch {
          record = { ...record, review: 'unavailable' }
          notify('Could not confirm cloud transcription. The score created in your browser is ready.')
        }
        put(record)
      }
    } catch {
      issues.current.add(item.id)
      setFailed((prev) => ({
        ...prev,
        [item.id]: { item: record, generated, pcm: reviewPCM },
      }))
      notify('Score not synced. Retry or download a copy before leaving.')
    } finally {
      revisions.current++
      pending.current.delete(item.id)
      setSyncing((prev) => prev.filter((id) => id !== item.id))
    }
  }
  async function remove(item: Upload) {
    try {
      revisions.current++
      if (!owner) return showAccount(true)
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
      showAccount(false)
      if (libraryScore) router.replace('/library')
      notify('Transcription deleted.')
    } catch {
      notify('Could not delete the transcription.')
    }
  }
  function favorite(piece: Piece) {
    const active = favorites.includes(piece.id)
    const count = likes[piece.id]
    const description =
      count === undefined ? undefined : count.toLocaleString('en-US') + (count === 1 ? ' like' : ' likes')
    function showCount(value: number) {
      setLikes((prev) => ({ ...prev, [piece.id]: value }))
    }
    return (
      <button
        className="btn secondary"
        aria-label={(active ? 'Remove from favorites: ' : 'Save to favorites: ') + piece.title}
        aria-pressed={active}
        aria-description={description}
        title={description}
        disabled={!ready || !!accountStatus}
        onClick={async () => {
          if (!owner) return showAccount(true)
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
        {active ? 'Saved' : 'Save score'}
        {count !== undefined && <span className="like-count">{compactCount.format(count)}</span>}
      </button>
    )
  }
  function card(piece: Piece) {
    return (
      <article key={piece.id} className="card">
        <div className="cover">
          <ScoreThumbnail src={sheetPreview(piece)} />
          <div className="cover-controls">
            {player.button(piece)}
            <span className="duration">{piece.duration}</span>
          </div>
        </div>
        <div className="card-title">
          <Link href={'/scores/' + piece.id} draggable={false}>
            {piece.title}
          </Link>
          <strong>
            {store.owned.includes(piece.id) ? (
              <Check size={18} aria-label="Purchased" />
            ) : !piece.price ? (
              <span title="Free PDF, MusicXML and MP3">All free</span>
            ) : piece.freePdf ? (
              'Free PDF'
            ) : (
              price(piece)
            )}
          </strong>
        </div>
        <div className="card-meta">
          <p>{piece.composer}</p>
          <Difficulty level={piece.level} />
        </div>
      </article>
    )
  }
  const home = pathname === '/'
  const libraryTab = pathname === '/library' || pathname === '/favorites'
  const library = libraryScore || libraryTab
  const toast = msg ? (
    <div className="toast" role="status">
      {msg}
    </div>
  ) : null
  const header = !editorPage && (
    <header className={scorePage || libraryScore ? 'reader-header' : undefined}>
      <div
        className="wrap top"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a')) clear()
        }}
      >
        <Logo />
        <nav aria-label="Main" className={mobile === 'menu' ? 'expanded' : ''}>
          <Link className={home ? 'active' : ''} aria-current={home ? 'page' : undefined} href="/">
            Home
          </Link>
          <Link
            className={pathname === '/browse' || scorePage ? 'active' : ''}
            aria-current={pathname === '/browse' ? 'page' : undefined}
            href="/browse"
          >
            Sheet Music
          </Link>
          <Link
            className={pathname.startsWith('/transcribe') ? 'active' : ''}
            aria-current={pathname === '/transcribe' ? 'page' : undefined}
            href="/transcribe"
          >
            Transcribe
          </Link>
          <Link className={library ? 'compact active' : 'compact'} href="/library">
            My Library
          </Link>
          <button className="compact mobile-account" disabled={!ready} onClick={() => showAccount(true)}>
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
            My Library
          </Link>
          <button
            className={avatar || accountStatus ? 'account-link avatar' : 'account-link'}
            disabled={!ready}
            onClick={() => showAccount(true)}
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
  )
  return (
    <>
      {header}
      <main
        className={editorPage ? 'editor-shell' : scorePage || libraryScore ? 'score-main' : 'wrap'}
        onClick={() => setMobile(undefined)}
      >
        <ShopContext.Provider
          value={{
            openAccount: () => showAccount(true),
            card,
            track: async (id, user) => {
              const row = await recordingSummary(user, id)
              if (!row) throw new Error('Check My Library for your recording.')
              if (user !== identity.current) return
              revisions.current++
              setUploads((old) => [row, ...old.filter((r) => r.id !== id)])
            },
            generate: (item, pcm) => save(item, pcm, true),
            converterDraft,
            transcribeMP3: (file) => {
              const next = { file, hybrid: false }
              if (!owner) return void signInToTranscribe(next)
              setDraft(next)
              resetForm((key) => key + 1)
              router.push('/transcribe')
            },
            transcription: ready ? (
              <UploadForm
                key={formKey}
                draft={draft ?? converterDraft}
                prepareConversion={setConverterDraft}
                reset={() => {
                  // A deliberate reset must not restore a draft from another tab or the converter.
                  setDraft({ hybrid: false })
                  setConverterDraft(undefined)
                  resetForm((key) => key + 1)
                }}
                signIn={signInToTranscribe}
                existing={(item) => {
                  put(item)
                  router.push('/library/' + encodeURIComponent(item.id))
                  resetForm((key) => key + 1)
                }}
                owner={owner}
                audioReview={store.audioReview}
                notify={notify}
              />
            ) : (
              <SettingsSkeleton />
            ),
            player,
            favorite,
            ready,
            signInToBuy: (piece) => {
              showAccount(true)
              setReturnPiece(piece)
            },
            store,
            accountStatus,
            libraryUnavailable,
            uploads,
            favorites,
            recordingControls,
            saveCopy: save,
            syncing,
            failed,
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
      {!editorPage && (
        <footer>
          <div className="wrap">
            <Copyright />
            <Link href="/browse" onClick={clear}>
              Sheet Music
            </Link>
            <Link href="/library" onClick={clear}>
              My Library
            </Link>
            {store.plans && <Link href="/pricing">Pricing</Link>}
            {!home && pathname !== '/mp3-converter' && <Link href="/mp3-converter">MP3 converter</Link>}
            {theme.selector}
          </div>
        </footer>
      )}
      {(home || pathname === '/browse' || libraryTab) && player.player}
      {accountOpen ? (
        <Modal close={() => showAccount(false)}>
          <AccountDialog
            store={store}
            piece={returnPiece}
            appearance={theme.appearance}
            transcribe={resumeUpload}
            onProfile={(change) =>
              setStore((prev) => (prev.user ? { ...prev, user: { ...prev.user, ...change } } : prev))
            }
          />
          {toast}
        </Modal>
      ) : (
        toast
      )}
    </>
  )
}

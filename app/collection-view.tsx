'use client'

import Link from 'next/link'
import { useState } from 'react'
import { searchCatalog } from '@/lib/catalog-search'
import { SheetCard, SheetCards, SheetUpload, useSheetList } from './sheet-uploads'
import styles from './sheet-uploads.module.css'
import {
  ArrowRight,
  AudioLines,
  ChevronDown,
  FileMusic,
  Heart,
  Music2,
  LockKeyhole,
  Upload as UploadIcon,
} from 'lucide-react'
import { catalog, type Piece } from '@/lib/catalog'
import { CardSkeletons, Skeleton } from './skeletons'
import { RecordingCard } from './recording-card'
import { levels, useShop } from './shop-context'

type CollectionProps = {
  view: 'browse' | 'favorites' | 'library'
  search?: { query: string; results: Piece[] }
}

function LibraryHeader({ library, count }: { library: boolean; count?: number }) {
  return (
    <>
      <div className="section-top">
        <h1>{library ? 'My Library' : 'Favorites'}</h1>
        {library && (
          <Link className="btn primary" href="/transcribe">
            <UploadIcon size={18} />
            Upload audio
          </Link>
        )}
      </div>
      <div className="library-tabs">
        <Link href="/library" aria-current={library ? 'page' : undefined}>
          My scores
        </Link>
        <Link href="/favorites" aria-current={library ? undefined : 'page'}>
          <Heart size={16} fill={library ? 'none' : 'currentColor'} /> Favorites
          {count === undefined ? <Skeleton width="24px" /> : ' (' + count + ')'}
        </Link>
      </div>
    </>
  )
}

export function LibrarySkeleton({ library = true }: { library?: boolean }) {
  return (
    <section className="collection" aria-busy="true">
      <LibraryHeader library={library} />
      <div role="status" aria-label={library ? 'Loading your library' : 'Loading your favorites'}>
        {library ? (
          <>
            <div className="library-tools" aria-hidden="true">
              <Skeleton width="min(100%, 340px)" height={18} />
              <Skeleton width="176px" height={18} />
            </div>
            <h2>Transcriptions</h2>
          </>
        ) : (
          <div className="filters">
            <Skeleton width="50%" height={40} />
            <Skeleton width="20%" height={44} />
          </div>
        )}
        <CardSkeletons />
        {library && (
          <>
            <h2>Purchased sheet music</h2>
            <CardSkeletons />
          </>
        )}
      </div>
    </section>
  )
}

export function CollectionView(props: CollectionProps) {
  const {
    openAccount,
    card,
    store,
    ready,
    accountStatus,
    libraryUnavailable,
    uploads,
    favorites,
    level,
    setLevel,
    sort,
    setSort,
    clear,
  } = useShop()
  const [adding, setAdding] = useState(false)
  const library = props.view === 'library'
  const liked = props.view === 'favorites'
  const sheets = useSheetList(library ? store.user?.id : liked ? undefined : 'public')
  if ((library || liked) && !ready) return <LibrarySkeleton library={library} />
  if ((library || liked) && (accountStatus || libraryUnavailable)) {
    return (
      <section className="collection">
        <h1>{library ? 'My Library' : 'Favorites'}</h1>
        <div className="empty">
          <p role="alert">
            {accountStatus ? 'We couldn’t load your account.' : 'We couldn’t load your library.'}
          </p>
          <button className="btn primary" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      </section>
    )
  }
  if ((library || liked) && !store.user) {
    return (
      <section className="collection">
        <h1>{library ? 'My Library' : 'Favorites'}</h1>
        <div className="empty">
          <LockKeyhole size={30} />
          <p>
            {library
              ? 'Sign in to access your scores, favorites, purchases and MusicXML editor.'
              : 'Sign in to view and save your favorite sheet music.'}
          </p>
          <button className="btn primary" onClick={openAccount}>
            {library ? 'Sign in to My Library' : 'Sign in to Favorites'}
          </button>
        </div>
      </section>
    )
  }
  if (library && !sheets.items) return <LibrarySkeleton />
  const shared = props.view === 'browse' ? (sheets.items ?? []) : []
  const matches = props.search ? searchCatalog(shared, props.search.query) : shared
  const pieces = [...(props.search?.results ?? catalog), ...matches].filter((p) => {
    if (library && !store.owned.includes(p.id)) return false
    if (liked && !favorites.includes(p.id)) return false
    return level === levels[0] || p.level === level
  })
  const total = pieces.length
  if (sort === 'Bundle: low to high' || sort === 'Bundle: high to low') {
    const direction = sort === 'Bundle: low to high' ? 1 : -1
    pieces.sort((a, b) => direction * (('price' in a ? a.price : 0) - ('price' in b ? b.price : 0)))
  }
  if (sort === 'Title A–Z') pieces.sort((a, b) => a.title.localeCompare(b.title))

  return (
    <section className="collection">
      {library || liked ? (
        <LibraryHeader library={library} count={favorites.length} />
      ) : (
        <div className="section-top">
          <h1>{props.search ? 'Search results' : 'Sheet Music'}</h1>
        </div>
      )}
      {props.search && (
        <div className="search-summary">
          <span role="status">
            {total} {total === 1 ? 'piece' : 'pieces'} for <strong>“{props.search.query}”</strong>
          </span>
          <Link href="/browse" onClick={clear}>
            Clear search
          </Link>
        </div>
      )}
      {library && (
        <>
          <div className="library-tools">
            <p className="identity">
              Signed in as {store.user?.email} <button onClick={openAccount}>Manage account</button>
            </p>
            <div className={styles.tools}>
              <a className="inline-link" href="/editor">
                <FileMusic size={17} /> Open MusicXML editor
              </a>
              <button className="btn secondary" aria-expanded={adding} onClick={() => setAdding(!adding)}>
                <UploadIcon size={16} />
                Upload sheet music
              </button>
            </div>
          </div>
          {adding && store.user && (
            <SheetUpload key={store.user.id} owner={store.user.id} close={() => setAdding(false)} />
          )}
          {sheets.error}
          {!!sheets.items?.length && (
            <>
              <h2>Uploaded sheet music</h2>
              <div className="grid">
                <SheetCards items={sheets.items} library />
              </div>
            </>
          )}
          <h2>Transcriptions</h2>
          {uploads.length ? (
            <div className="grid personal">
              {uploads.map((item) => (
                <RecordingCard key={store.user?.id + item.id} item={item} />
              ))}
            </div>
          ) : (
            <div className="empty">
              <AudioLines />
              <p>Upload a recording to create your first score.</p>
              <Link className="inline-link" href="/transcribe">
                Transcribe audio <ArrowRight size={16} />
              </Link>
            </div>
          )}
          <h2>Purchased sheet music</h2>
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
              {['Popular', 'Bundle: low to high', 'Bundle: high to low', 'Title A–Z'].map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
            <ChevronDown size={16} />
          </label>
        </div>
      )}
      {props.view === 'browse' && sheets.error}
      {pieces.length ? (
        <div className="grid">
          {pieces.map((piece) =>
            'price' in piece ? card(piece) : <SheetCard key={piece.id} item={piece} />,
          )}
        </div>
      ) : props.view === 'browse' && !sheets.items ? (
        <CardSkeletons />
      ) : (
        <div className="empty">
          {liked ? <Heart /> : <Music2 />}
          <p>
            {library
              ? 'Your purchases will appear here.'
              : liked && !favorites.length
                ? 'Open a piece and choose “Save score” to add it here.'
                : 'No matching pieces. Try a different title, composer, or level.'}
          </p>
          <Link href="/browse" onClick={clear} className="inline-link">
            Browse all sheet music <ArrowRight size={16} />
          </Link>
        </div>
      )}
    </section>
  )
}

'use client'

import Link from 'next/link'
import {
  ArrowRight,
  AudioLines,
  ChevronDown,
  FileMusic,
  ChevronRight,
  Heart,
  Music2,
  LockKeyhole,
  Upload as UploadIcon,
} from 'lucide-react'
import { catalog, type Piece } from '@/lib/catalog'
import { title } from '@/lib/library'
import { levels, useShop } from './shop-context'

type CollectionProps = {
  view: 'browse' | 'favorites' | 'library'
  search?: { query: string; results: Piece[] }
}

export function CollectionView(props: CollectionProps) {
  const {
    open,
    card,
    store,
    accountStatus,
    uploads,
    favorites,
    showRecording,
    syncing,
    failed,
    play,
    level,
    setLevel,
    sort,
    setSort,
    clear,
  } = useShop()
  const library = props.view === 'library'
  const liked = props.view === 'favorites'
  if ((library || liked) && accountStatus) {
    return (
      <section className="collection" aria-busy={accountStatus === 'loading'}>
        <h1>{library ? 'My Library' : 'Favorites'}</h1>
        {accountStatus === 'loading' ? (
          <p role="status">{library ? 'Loading your library…' : 'Loading your favorites…'}</p>
        ) : (
          <div className="empty">
            <p>We couldn’t load your account.</p>
            <button className="btn primary" onClick={() => location.reload()}>
              Try again
            </button>
          </div>
        )}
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
          <button className="btn primary" onClick={() => open('account')}>
            {library ? 'Sign in to My Library' : 'Sign in to Favorites'}
          </button>
        </div>
      </section>
    )
  }
  const pieces = (props.search?.results ?? catalog).filter((p) => {
    if (library && !store.owned.includes(p.id)) return false
    if (liked && !favorites.includes(p.id)) return false
    return level === levels[0] || p.level === level
  })
  if (sort === 'Price: low to high') pieces.sort((a, b) => a.price - b.price)
  if (sort === 'Price: high to low') pieces.sort((a, b) => b.price - a.price)
  if (sort === 'Title A–Z') pieces.sort((a, b) => a.title.localeCompare(b.title))

  return (
    <section className="collection">
      <div className="section-top">
        <h1>
          {props.search ? 'Search results' : library ? 'My Library' : liked ? 'Favorites' : 'Sheet Music'}
        </h1>
        {library && (
          <Link className="btn primary" href="/transcribe">
            <UploadIcon size={18} />
            Upload audio
          </Link>
        )}
      </div>
      {(library || liked) && (
        <div className="library-tabs">
          <Link href="/library" aria-current={library ? 'page' : undefined}>
            My scores
          </Link>
          <Link href="/favorites" aria-current={liked ? 'page' : undefined}>
            <Heart size={16} fill={liked ? 'currentColor' : 'none'} /> Favorites ({favorites.length})
          </Link>
        </div>
      )}
      {props.search && (
        <div className="search-summary">
          <span role="status">
            {pieces.length} {pieces.length === 1 ? 'piece' : 'pieces'} for{' '}
            <strong>“{props.search.query}”</strong>
          </span>
          <Link href="/browse" onClick={clear}>
            Clear search
          </Link>
        </div>
      )}
      {library && (
        <p className="identity">
          Signed in as {store.user?.email} <button onClick={() => open('account')}>Manage account</button>
        </p>
      )}
      {library && (
        <button className="inline-link library-editor" onClick={() => open('editor')}>
          <FileMusic size={17} />
          Open MusicXML editor
        </button>
      )}
      {library && (
        <>
          <h2>Transcriptions</h2>
          {uploads.length ? (
            <div className="personal">
              {uploads.map((i) => (
                <div key={i.id}>
                  <AudioLines size={24} />
                  <button className="record" onClick={() => showRecording(i)}>
                    {title(i)}
                    <small>
                      {new Date(i.created).toLocaleDateString()} · {'remote' in i ? i.bpm : i.score.bpm} BPM{' '}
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
                  {play(i)}
                  <button className="icon" aria-label={'View ' + title(i)} onClick={() => showRecording(i)}>
                    <ChevronRight size={20} />
                  </button>
                </div>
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
          <Link href="/browse" onClick={clear} className="inline-link">
            Browse all sheet music <ArrowRight size={16} />
          </Link>
        </div>
      )}
    </section>
  )
}

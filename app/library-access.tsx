'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { resolveRecording, type Recording, type Upload } from '@/lib/library'
import { useShop } from './shop-context'
import { ReaderSkeleton } from './skeletons'

export function LibraryAccess({ children, editor }: { children: ReactNode; editor?: boolean }) {
  const { ready, store, openAccount, accountStatus, libraryUnavailable } = useShop()
  if (!ready) return <ReaderSkeleton />
  if (accountStatus || libraryUnavailable)
    return (
      <div className="empty">
        <p role="alert">
          {accountStatus ? 'We couldn’t load your account.' : 'We couldn’t load your library.'}
        </p>
        <button className="btn primary" onClick={() => location.reload()}>
          Try again
        </button>
        {editor && <Link href="/">Back to home</Link>}
      </div>
    )
  if (!store.user)
    return (
      <div className="empty">
        <p>
          {editor ? 'Sign in to use the MusicXML editor.' : 'Sign in to view your private transcription.'}
        </p>
        <button className="btn primary" onClick={openAccount}>
          Sign in to My Library
        </button>
        {editor && <Link href="/">Back to home</Link>}
      </div>
    )
  return children
}

type RenderScore = (item: Upload) => ReactNode

export function LibraryItem({
  id,
  children,
  editing,
}: {
  id: string
  children: RenderScore
  editing?: boolean
}) {
  const { uploads } = useShop()
  const latest = uploads.find((item) => item.id === id)
  // A background review or library refresh must not replace an open draft.
  const [initial] = useState(latest)
  const row = editing ? initial : latest
  if (!row)
    return (
      <div className="empty">
        <p>This score isn’t in your library.</p>
        <Link className="inline-link" href="/library">
          Back to My Library
        </Link>
      </div>
    )
  if (!('remote' in row)) return children(row)
  return (
    <StoredScore
      key={[row.owner, row.id, row.revision, row.review, row.audioExt].join('/')}
      row={row}
      includeRating={!editing}
    >
      {children}
    </StoredScore>
  )
}

function StoredScore({
  row,
  children,
  includeRating,
}: {
  row: Recording
  children: RenderScore
  includeRating: boolean
}) {
  // A refreshed library index can replace the row without changing its revision.
  const [source] = useState(row)
  const [item, setItem] = useState<Upload>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    resolveRecording(source, includeRating).then(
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
  }, [source, includeRating])
  if (failed)
    return (
      <div className="empty">
        <p role="alert">Your score couldn’t load.</p>
        <button className="btn secondary" onClick={() => location.reload()}>
          Try again
        </button>
      </div>
    )
  return item ? children(item) : <ReaderSkeleton />
}

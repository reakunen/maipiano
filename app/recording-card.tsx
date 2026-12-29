import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, FileMusic } from 'lucide-react'
import { resolveRecording, title, type Recording } from '@/lib/library'
import type { Score } from '@/lib/score'
import { SheetSkeleton } from './skeletons'
import { Difficulty } from './difficulty'
import { useShop } from './shop-context'

const reviewLabels = {
  queued: 'Transcription queued',
  specialist: 'Piano model',
  assisted: 'Piano model · GPT reviewed',
  processing: 'Transcribing',
  applied: 'Reviewed',
  hybrid: 'GPT transcription',
  unavailable: 'Browser transcription',
}

type Preview = {
  source: string | Recording | Score
  url?: string
  level?: Score['level']
  composer?: string
}

function useThumbnail(item: Recording) {
  const target = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<Preview>()
  // Library refreshes return new objects even when the stored edition is unchanged.
  const source = 'remote' in item ? (item.revision ?? item) : item.score
  const current = preview?.source === source ? preview : undefined

  useEffect(() => {
    if (current) return
    let cancelled = false
    async function render() {
      try {
        const [{ score }, { openPreview }] = await Promise.all([
          resolveRecording(item),
          import('@/lib/exports'),
        ])
        if (cancelled) return
        const doc = await openPreview(score)
        try {
          if (cancelled) return
          const svg = new Blob([doc.render(1)], { type: 'image/svg+xml' })
          setPreview({
            source,
            url: URL.createObjectURL(svg),
            level: score.level,
            composer: score.composer === 'Personal upload' ? '' : score.composer,
          })
        } finally {
          doc.close()
        }
      } catch {
        if (!cancelled) setPreview({ source })
      }
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        void render()
      },
      { rootMargin: '200px' },
    )
    observer.observe(target.current!)
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [item, source, current])

  useEffect(() => {
    const url = current?.url
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [current])

  return { target, preview: current }
}

export function RecordingCard({ item }: { item: Recording }) {
  if ('remote' in item && item.awaitingScore) {
    const retry = item.review === 'unavailable'
    return (
      <article className="card">
        <div className="cover">
          <div className="record-preview">{retry ? 'No score generated' : <SheetSkeleton />}</div>
        </div>
        <div className="card-title">
          <Link className="record" href={retry ? '/transcribe' : '/transcribe/generating?score=' + item.id}>
            {title(item)}
          </Link>
        </div>
        <small role="status">{retry ? 'Select the same file to retry' : 'Transcribing…'}</small>
      </article>
    )
  }
  return <SavedCard item={item} />
}
function SavedCard({ item }: { item: Recording }) {
  const { syncing, failed, player } = useShop()
  const { target, preview } = useThumbnail(item)
  const { setCover } = player
  const cover = player.current?.id === item.id ? preview?.url : undefined
  // Share the card’s rendered page, including when it finishes after playback starts.
  useEffect(() => {
    if (!cover) return
    setCover(cover)
    return () => setCover(undefined)
  }, [cover, setCover])

  const bpm = 'remote' in item ? item.bpm : item.score.bpm
  const status = failed[item.id]
    ? 'Sync incomplete'
    : syncing.includes(item.id)
      ? 'Saving…'
      : item.review && reviewLabels[item.review]

  return (
    <article className="card">
      <div className="cover">
        <div className="record-preview" ref={target} aria-busy={!preview}>
          {preview?.url ? (
            <img src={preview.url} alt="" />
          ) : preview ? (
            <span>
              <FileMusic size={22} /> Preview unavailable
            </span>
          ) : (
            <SheetSkeleton />
          )}
        </div>
        <div className="cover-controls">
          {player.button(item)}
          <span className="duration">{bpm} BPM</span>
          <ChevronRight size={18} aria-hidden="true" />
        </div>
      </div>
      <div className="card-title">
        <Link
          className="record"
          href={'/library/' + encodeURIComponent(item.id)}
          aria-label={'View ' + title(item)}
        >
          {title(item)}
        </Link>
      </div>
      <p className="record-meta">
        {preview?.composer && <span className="record-composer">{preview.composer}</span>}
        <span>{new Date(item.created).toLocaleDateString()}</span>
        {item.audioExt && <span>Original audio</span>}
      </p>
      {preview?.level && <Difficulty level={preview.level} />}
      {status && <small role="status">{status}</small>}
    </article>
  )
}

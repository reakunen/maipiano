'use client'

import { CirclePlay, Sparkles, Upload as UploadIcon } from 'lucide-react'
import { catalog } from '@/lib/catalog'
import { PopularCarousel } from '../popular-carousel'
import { useShop } from '../shop-context'

export default function HomePage() {
  const { open, card } = useShop()
  return (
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
  )
}

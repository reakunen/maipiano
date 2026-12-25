'use client'

import { Upload } from 'lucide-react'
import { catalog } from '@/lib/catalog'
import { PopularCarousel } from '../popular-carousel'
import { useShop } from '../shop-context'

export default function HomePage() {
  const { open, card, accountStatus } = useShop()
  return (
    <>
      <section className="hero">
        <div className="copy">
          <h1>
            Turn audio into
            <br />
            <em>piano sheet music</em>
          </h1>
          <p>
            Choose a playing level for your recording.
            <br className="wide" /> Get a printable PDF and editable MusicXML.
          </p>
          <button
            className="btn primary hero-upload"
            disabled={!!accountStatus}
            onClick={() => open('upload')}
          >
            <Upload size={22} aria-hidden="true" />
            Upload audio
          </button>
        </div>
      </section>
      <PopularCarousel>{catalog.map(card)}</PopularCarousel>
    </>
  )
}

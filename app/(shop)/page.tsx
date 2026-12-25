'use client'

import Link from 'next/link'
import { Upload } from 'lucide-react'
import { catalog } from '@/lib/catalog'
import { PopularCarousel } from '../popular-carousel'
import { useShop } from '../shop-context'

export default function HomePage() {
  const { card } = useShop()
  return (
    <>
      <section className="hero">
        <div className="copy">
          <h1>
            Turn audio into
            <br />
            piano sheet music
          </h1>
          <p>Choose your playing level and get a printable PDF and editable MusicXML.</p>
          <Link className="btn primary hero-upload" href="/transcribe">
            <Upload size={19} aria-hidden="true" />
            Upload audio
          </Link>
        </div>
        <div className="folio" aria-hidden="true">
          {[1, 2].map((page) => (
            <div key={page}>
              <img src={`/art/clair-de-lune-page-${page}.webp`} width="1224" height="1584" alt="" />
            </div>
          ))}
        </div>
      </section>
      <PopularCarousel>{catalog.map(card)}</PopularCarousel>
    </>
  )
}

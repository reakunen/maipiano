import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react'

export function PopularCarousel({ children }: { children: ReactNode }) {
  const track = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ index: 0, last: 0 })
  const destination = useRef<number | null>(null)
  const drag = useRef<{ x: number; left: number } | null>(null)

  // Measure the real spacing so navigation follows CSS at every breakpoint.
  function stride(row: HTMLDivElement) {
    const [first, second] = row.children
    return second ? second.getBoundingClientRect().left - first.getBoundingClientRect().left : row.clientWidth
  }

  useEffect(() => {
    const row = track.current!
    let spacing = 0
    let previous = { index: 0, last: 0 }
    function update() {
      const step = stride(row)
      if (!step) return
      const max = row.scrollWidth - row.clientWidth
      const last = Math.round(max / step)
      // Keep the same leading card, or stay at the end when rotating a phone.
      if (spacing && step !== spacing) {
        const anchor = previous.index === previous.last ? last : previous.index
        row.scrollTo({ left: anchor * step, behavior: 'instant' })
        destination.current = null
      }
      spacing = step
      const index = Math.max(0, Math.min(last, Math.round(row.scrollLeft / step)))
      if (destination.current === index) destination.current = null
      if (index !== previous.index || last !== previous.last) {
        previous = { index, last }
        setPosition(previous)
      }
    }
    const resize = new ResizeObserver(update)
    resize.observe(row)
    if (row.firstElementChild) resize.observe(row.firstElementChild)
    row.addEventListener('scroll', update)
    return () => {
      resize.disconnect()
      row.removeEventListener('scroll', update)
    }
  }, [])

  // Keep Tab inside the current set of cards, including after Home and End.
  useEffect(() => {
    const cards = track.current!.children
    const end = position.index + cards.length - position.last
    Array.from(cards).forEach((card, i) => {
      card.toggleAttribute('inert', i < position.index || i >= end)
    })
  }, [position])

  function move(index: number) {
    const row = track.current!
    const target = index < 0 ? position.last : index > position.last ? 0 : index
    destination.current = target
    row.scrollTo({ left: target * stride(row) })
  }

  // A second click or keystroke can arrive before the first animation has finished.
  function step(direction: number) {
    move((destination.current ?? position.index) + direction)
  }

  function finishDrag(row: HTMLDivElement) {
    const start = drag.current
    drag.current = null
    if (!row.classList.contains('dragging')) return
    // Restoring scroll snap can immediately change scrollLeft.
    const left = row.scrollLeft
    row.classList.remove('dragging')
    if (!start) return
    const spacing = stride(row)
    if (!spacing) return
    const delta = (left - start.left) / spacing
    const count = Math.abs(delta) < 0.2 ? 0 : Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta)))
    const target = Math.round(start.left / spacing) + count
    move(Math.max(0, Math.min(position.last, target)))
  }

  return (
    <section className="popular" aria-roledescription="carousel" aria-labelledby="popular-title">
      <h2 id="popular-title">Popular sheet music</h2>
      <Link className="inline-link" href="/browse">
        View all <ArrowRight size={17} />
      </Link>
      <button
        className="round arrow previous"
        aria-label="Previous pieces"
        aria-controls="popular-track"
        onClick={() => step(-1)}
      >
        <ChevronLeft size={19} />
      </button>
      <button
        className="round arrow next"
        aria-label="Next pieces"
        aria-controls="popular-track"
        onClick={() => step(1)}
      >
        <ChevronRight size={19} />
      </button>
      <div
        id="popular-track"
        className="popular-track"
        ref={track}
        tabIndex={0}
        role="group"
        aria-label="Sheet music previews"
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          if (event.target !== event.currentTarget) event.currentTarget.focus({ preventScroll: true })
          if (event.key === 'Home') move(0)
          else if (event.key === 'End') move(position.last)
          else step(event.key === 'ArrowLeft' ? -1 : 1)
        }}
        onDragStart={(event) => event.preventDefault()}
        onWheel={() => {
          destination.current = null
        }}
        onPointerDown={(event) => {
          destination.current = null
          if (event.pointerType === 'mouse' && event.button === 0)
            drag.current = { x: event.clientX, left: event.currentTarget.scrollLeft }
        }}
        onPointerMove={(event) => {
          if (!drag.current || !(event.buttons & 1)) return
          const row = event.currentTarget
          const delta = drag.current.x - event.clientX
          if (!row.hasPointerCapture(event.pointerId)) {
            if (Math.abs(delta) < 6) return
            row.setPointerCapture(event.pointerId)
            row.classList.add('dragging')
          }
          row.scrollLeft = drag.current.left + delta
        }}
        onPointerUp={(event) => finishDrag(event.currentTarget)}
        onPointerCancel={(event) => finishDrag(event.currentTarget)}
        onPointerLeave={(event) => finishDrag(event.currentTarget)}
        onLostPointerCapture={(event) => finishDrag(event.currentTarget)}
      >
        {children}
      </div>
      <div className="popular-dots" role="group" aria-label="Carousel position">
        {Array.from({ length: position.last + 1 }, (_, i) => (
          <button
            key={i}
            aria-label={'Show pieces starting at ' + (i + 1)}
            aria-current={position.index === i}
            aria-controls="popular-track"
            onClick={() => move(i)}
          />
        ))}
      </div>
    </section>
  )
}

import { scoreSeconds } from './tempo'
import type { Measure } from './measures'
import type { Score } from './score'
import { openPreview } from './exports'

// Verovio draws each staff as five horizontal paths inside the translated
// page margin. Reading the outer lines keeps the hit areas aligned at any zoom.
function measureBounds(svg: string) {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const layer = doc.querySelector<SVGSVGElement>('svg.definition-scale')
  const margin = doc.querySelector<SVGGElement>('.page-margin')
  if (!layer || !margin) return []
  const { width, height } = layer.viewBox.baseVal
  const offset = margin.transform.baseVal.consolidate()?.matrix
  const x = (value: number) => (100 * (value + (offset?.e ?? 0))) / width
  const y = (value: number) => (100 * (value + (offset?.f ?? 0))) / height
  return Array.from(margin.querySelectorAll('.measure'), (measure) => {
    const lines = measure.querySelectorAll('.staff > path')
    const first = lines[0]?.getAttribute('d')?.match(/^M([\d.-]+) ([\d.-]+) L([\d.-]+)/)
    const last = lines[lines.length - 1]?.getAttribute('d')?.match(/^M[\d.-]+ ([\d.-]+)/)
    if (!first || !last) return null
    return { left: x(+first[1]), right: x(+first[3]), top: y(+first[2]), bottom: y(+last[1]) }
  })
}

export async function renderTranscription(source: Score, signal: AbortSignal, urls: string[]) {
  const doc = await openPreview(source)
  try {
    const { score } = doc
    const beats = (score.beats * 4) / (score.denominator ?? 4)
    const first = score.notes.reduce((min, note) => Math.min(min, note.start), Infinity)
    const pickup = score.pickup && first > 0 && first < beats
    const duration = scoreSeconds(score, score.notes.reduce((end, n) => Math.max(end, n.start + n.duration), 0))
    const pages: Measure[][] = []
    const timeline: { bar: number; start: number }[] = []
    for (let page = 1; page <= doc.pages; page++) {
      signal.throwIfAborted()
      const svg = doc.render(page)
      urls.push(URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })))
      const measures: Measure[] = []
      for (const bounds of measureBounds(svg)) {
        const bar = timeline.length + 1
        const start = scoreSeconds(score, bar === 1 && pickup ? first : (bar - 1) * beats)
        timeline.push({ bar, start })
        if (bounds) measures.push({ ...bounds, bar, start, number: pickup ? bar - 1 : bar })
      }
      pages.push(measures)
      if (page < doc.pages) await new Promise((resolve) => setTimeout(resolve, 0))
    }
    return { urls, pages, timeline, duration, noteCount: score.notes.length }
  } finally {
    doc.close()
  }
}

import { buffer } from 'node:stream/consumers'
import { setImmediate } from 'node:timers/promises'
import svgToPDF from 'svg-to-pdfkit'
import createVerovio from 'verovio/wasm'
import { edition, layoutScore, pageSVG } from './engraving'
import { musicXML } from './musicxml'
import PDFDocument from './pdf-document.mjs'
import { renderMp3 } from './piano'
import type { Score } from './score'

let engine: ReturnType<typeof createVerovio> | undefined

async function printScore(score: Score, xml: string) {
  engine ??= createVerovio().catch((error) => {
    engine = undefined
    throw error
  })
  const toolkit = layoutScore(await engine, score, xml)
  try {
    const pdf = new PDFDocument({
      size: 'A4',
      margin: 0,
      font: 'Times-Roman',
      info: { Title: score.title, Author: score.composer, Creator: 'MaiPiano.com' },
    })
    for (let page = 1; page <= toolkit.getPageCount(); page++) {
      if (page > 1) pdf.addPage()
      // Verovio supplies all notation and symbols inline. External images
      // and documents are never part of a personal score.
      // SVG-to-PDFKit doesn't evaluate Verovio's stylesheet. Inline the
      // strokes (including staff lines and stems) and hide layout markers.
      const svg = pageSVG(toolkit, score, page)
        .replace(/<(ellipse|path|polygon|polyline|rect)\b/g, '<$1 stroke="black"')
        .replace(/<g ([^>]*class="[^"]*\bplaceholder\b[^"]*")/g, '<g display="none" $1')
      svgToPDF(pdf, svg, 0, 0, {
        width: pdf.page.width,
        height: pdf.page.height,
        fontCallback: (_family, _bold, italic) => (italic ? 'Times-Italic' : 'Times-Roman'),
        imageCallback: () => {
          throw new Error('Unexpected image in score')
        },
        warningCallback: () => {
          throw new Error('Unable to render notation')
        },
      })
      await setImmediate()
    }
    pdf.end()
    return await buffer(pdf)
  } finally {
    toolkit.destroy()
  }
}

async function render(source: Score) {
  const score = edition(source)
  const xml = musicXML(score)
  const pdf = await printScore(score, xml)
  const playback = await renderMp3(score)
  return {
    pdf,
    musicxml: Buffer.from(xml),
    mp3: Buffer.from(await playback.arrayBuffer()),
  }
}

// Keep only one WASM layout and one full-length audio mix in memory per
// Node process. Failed exports must not stop the next request.
let ready = Promise.resolve()
export function renderRevision(score: Score) {
  const files = ready.then(() => render(score))
  ready = files.then(
    () => {},
    () => {},
  )
  return files
}

import type { VerovioModule } from 'verovio'
import { arrangeScore } from './arrangement'
import { escapeXML, musicXML } from './musicxml'
import type { Score } from './score'

type Format = 'pdf' | 'musicxml' | 'mp3'

function validate(score: Score) {
  if (
    !score.notes.length ||
    !Number.isFinite(score.bpm) ||
    score.bpm <= 0 ||
    !Number.isInteger(score.beats) ||
    score.beats <= 0 ||
    score.notes.some(
      (n) =>
        !Number.isFinite(n.start + n.duration) ||
        n.start < 0 ||
        n.duration <= 0 ||
        !Number.isInteger(n.pitch) ||
        n.pitch < 0 ||
        n.pitch > 127,
    )
  ) {
    throw new Error('This score has no playable notes or contains invalid timing.')
  }
}

let engine: Promise<VerovioModule> | undefined

async function loadEngine() {
  // This self-contained WASM loader has Node-specific branches which should
  // never be resolved by the browser bundler. The postinstall step copies it.
  const url = '/verovio-module.mjs'
  const loader: typeof import('verovio/wasm') = await import(/* webpackIgnore: true */ url)
  return loader.default()
}

async function engrave(score: Score) {
  const [{ VerovioToolkit }, wasm] = await Promise.all([
    import('verovio/esm'),
    (engine ??= loadEngine().catch((error) => {
      engine = undefined
      throw error
    })),
  ])
  const toolkit = new VerovioToolkit(wasm)
  try {
    toolkit.setOptions({
      inputFrom: 'musicxml',
      header: 'none',
      footer: 'none',
      svgViewBox: true,
      svgTextAsPaths: true,
      svgFormatRaw: true,
      pageMarginTop: 275,
      pageMarginBottom: 140,
      pageMarginLeft: 125,
      pageMarginRight: 125,
      spacingStaff: 10,
      spacingSystem: 12,
      spacingLinear: score.level === 'Beginner' ? 0.45 : 0.35,
      justifyVertically: true,
      breaksNoWidow: true,
      minLastJustification: 0.55,
    })
    if (!toolkit.loadData(musicXML(score)) || !toolkit.getPageCount()) {
      throw new Error('Unable to lay out the score.')
    }
    return toolkit
  } catch (error) {
    toolkit.destroy()
    throw error
  }
}

function pageSVG(toolkit: Awaited<ReturnType<typeof engrave>>, score: Score, page: number) {
  const svg = toolkit.renderToSVG(page)
  const title = Array.from(score.title.trim()).slice(0, 64).join('')
  const size = Math.min(76, 3000 / Math.max(1, title.length))
  const byline = [score.composer.slice(0, 72), score.level].filter(Boolean).join(' · ')
  const heading = `<g fill="#17161b" font-family="Times New Roman, serif" text-anchor="middle">
    <text class="score-title" x="1050" y="150" font-size="${size}">${escapeXML(title)}</text>
    <text x="1050" y="220" font-size="40" font-style="italic">${escapeXML(byline)}</text>
    <text x="1050" y="2890" font-size="32">${page} / ${toolkit.getPageCount()}</text>
  </g>`
  return svg.replace(/<\/svg>\s*$/, () => heading + '</svg>')
}

// The built-in PDF fonts cannot encode many characters found in filenames.
// Use the browser's fonts for these titles while keeping all notation vector.
function titleImage(text: string, size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = 2100
  canvas.height = 200
  const ctx = canvas.getContext('2d')!
  ctx.font = `${size}px "Times New Roman", serif`
  ctx.textAlign = 'center'
  ctx.fillStyle = '#17161b'
  ctx.fillText(text, 1050, 150, 1850)
  return canvas.toDataURL('image/png')
}

function edition(source: Score) {
  validate(source)
  return arrangeScore(source)
}

export async function openPreview(source: Score) {
  const score = edition(source)
  const toolkit = await engrave(score)
  return {
    pages: toolkit.getPageCount(),
    render: (page: number) => pageSVG(toolkit, score, page),
    close: () => toolkit.destroy(),
  }
}

async function pdfFile(score: Score) {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import('jspdf'), import('svg2pdf.js')])
  const toolkit = await engrave(score)
  try {
    const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true, putOnlyUsedFonts: true })
    pdf.setProperties({ title: score.title, author: score.composer, creator: 'MaiPiano.com' })
    const parser = new DOMParser()
    let image: string | undefined
    for (let page = 1; page <= toolkit.getPageCount(); page++) {
      if (page > 1) pdf.addPage()
      const svg = parser.parseFromString(pageSVG(toolkit, score, page), 'image/svg+xml')
      if (svg.querySelector('parsererror')) throw new Error('Unable to format the score.')
      const title = svg.querySelector('.score-title')
      if (title?.textContent && /[^\x20-\x7e]/.test(title.textContent)) {
        image ??= titleImage(title.textContent, Number(title.getAttribute('font-size')))
        pdf.addImage(image, 'PNG', 0, 0, 210, 20, 'score-title')
        title.remove()
      }
      // svg2pdf uses the PDF viewport for nested SVGs without dimensions.
      // Give Verovio's internal 10x coordinate system its outer page size.
      const scoreLayer = svg.querySelector('svg.definition-scale')
      scoreLayer?.setAttribute('width', '2100')
      scoreLayer?.setAttribute('height', '2970')
      // Resolve mirrored text glyphs in place. Otherwise svg2pdf clips
      // their ascenders when calculating a reusable symbol's bounds.
      svg.querySelectorAll('use').forEach((use) => {
        const id = use.getAttribute('xlink:href')?.slice(1)
        if (!id?.startsWith('text-')) return
        const path = svg.getElementById(id)?.cloneNode(true) as SVGPathElement | undefined
        if (!path) return
        path.removeAttribute('id')
        path.setAttribute(
          'transform',
          [use.getAttribute('transform'), path.getAttribute('transform')].join(' '),
        )
        use.replaceWith(path)
      })
      await svg2pdf(document.importNode(svg.documentElement, true), pdf, { width: 210, height: 297 })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    return pdf.output('blob')
  } finally {
    toolkit.destroy()
  }
}

export async function previewAudio(source: Score): Promise<Blob> {
  const score = edition(source)
  const { renderMp3 } = await import('./piano')
  return renderMp3(score, 30)
}

export async function scoreFile(source: Score, format: Format): Promise<Blob> {
  const score = edition(source)
  switch (format) {
    case 'musicxml':
      return new Blob([musicXML(score)], { type: 'application/vnd.recordare.musicxml+xml' })
    case 'pdf':
      return pdfFile(score)
    case 'mp3': {
      const { renderMp3 } = await import('./piano')
      return renderMp3(score)
    }
  }
}

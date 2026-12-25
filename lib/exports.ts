import type { VerovioModule } from 'verovio'
import { edition, layoutScore, pageSVG } from './engraving'
import { musicXML } from './musicxml'
import type { Score } from './score'

type Format = 'pdf' | 'musicxml' | 'mp3'

let engine: Promise<VerovioModule> | undefined

async function loadEngine() {
  // This self-contained WASM loader has Node-specific branches which should
  // never be resolved by the browser bundler. The postinstall step copies it.
  const url = '/verovio-module.mjs'
  const loader: typeof import('verovio/wasm') = await import(/* webpackIgnore: true */ url)
  return loader.default()
}

async function engrave(score: Score, editable = false) {
  engine ??= loadEngine().catch((error) => {
    engine = undefined
    throw error
  })
  return layoutScore(await engine, score, musicXML(score, editable))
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

export async function openPreview(source: Score, editable = false) {
  const score = edition(source)
  const toolkit = await engrave(score, editable)
  return {
    score,
    pages: toolkit.getPageCount(),
    pageFor: (index: number) => toolkit.getPageWithElement('mp-' + index),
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

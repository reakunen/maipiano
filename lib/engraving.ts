import { VerovioToolkit } from 'verovio/esm'
import type { VerovioModule } from 'verovio'
import { arrangeScore } from './arrangement'
import { escapeXML } from './musicxml'
import type { Score } from './score'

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

export function edition(source: Score) {
  validate(source)
  return arrangeScore(source)
}

export function layoutScore(wasm: VerovioModule, score: Score, xml: string) {
  const toolkit = new VerovioToolkit(wasm)
  try {
    const spacious = score.layout === 'Spacious'
    const compact = score.layout === 'Compact'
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
      spacingStaff: spacious ? 14 : compact ? 8 : 10,
      spacingSystem: spacious ? 20 : compact ? 8 : 12,
      spacingLinear: spacious ? 0.55 : compact ? 0.28 : score.level === 'Beginner' ? 0.45 : 0.35,
      justifyVertically: true,
      breaksNoWidow: true,
      minLastJustification: 0.55,
    })
    if (!toolkit.loadData(xml) || !toolkit.getPageCount()) {
      throw new Error('Unable to lay out the score.')
    }
    // A tempo marking can push one system onto a nearly empty final page.
    // Try a small vertical adjustment while keeping the same staff size.
    if (score.arrangement === 'cover' && !compact && !spacious && toolkit.getPageCount() > 1) {
      const count = toolkit.getPageCount()
      const last = toolkit.renderToSVG(count)
      if (last.match(/class="system"/g)?.length === 1) {
        toolkit.setOptions({ spacingSystem: 10, spacingStaff: 9 })
        if (!toolkit.loadData(xml) || !toolkit.getPageCount()) throw new Error('Unable to lay out the score.')
        if (toolkit.getPageCount() >= count) {
          toolkit.setOptions({ spacingSystem: 12, spacingStaff: 10 })
          if (!toolkit.loadData(xml) || !toolkit.getPageCount()) throw new Error('Unable to lay out the score.')
        }
      }
    }
    return toolkit
  } catch (error) {
    toolkit.destroy()
    throw error
  }
}

export function pageSVG(toolkit: VerovioToolkit, score: Score, page: number) {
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

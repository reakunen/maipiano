import maps from './measure-map.json'

type Engraving = {
  pages: number[][][]
  letter?: number[][][]
  excerpt?: number[][]
  pickup: boolean
  duration: number
  first: number
}

function range(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i)
}

// These two MIDI files unfold the repeats and alternate endings in the PDF.
// Numbers are one-based physical bars, counting each alternate ending once.
const repeats: Record<string, number[]> = {
  'the-entertainer': [
    ...range(1, 20),
    ...range(5, 19),
    21,
    ...range(22, 37),
    ...range(22, 36),
    38,
    ...range(39, 54),
    ...range(55, 70),
    ...range(55, 69),
    71,
    ...range(72, 91),
    ...range(76, 90),
    92,
  ],
  'maple-leaf-rag': [
    ...range(1, 16),
    ...range(1, 15),
    17,
    ...range(18, 33),
    ...range(18, 32),
    34,
    ...range(35, 50),
    ...range(51, 66),
    ...range(51, 65),
    67,
    ...range(68, 83),
    ...range(68, 82),
    84,
  ],
}

export function measureMap(
  id: string,
  edition: 'letter' | 'pages' | 'excerpt',
  preview = edition === 'excerpt',
) {
  const map: Engraving | undefined = (maps as Record<string, Engraving>)[id]
  if (!map) return { pages: [], timeline: [] }
  const rows = edition === 'excerpt' ? [map.excerpt ?? []] : (map[edition] ?? [])
  const count = map.pages.flat().reduce((sum, row) => sum + row.length - 3, 0)
  const order = repeats[id] ?? range(1, count)
  const timeline = order.map((bar, i) => {
    // The first ending in Für Elise is two eighths long in 3/8.
    const offset = id === 'fur-elise' && i > 8 ? 1 / 3 : 0
    return { bar, start: i === 0 ? map.first : (i - offset) * map.duration }
  })
  let bar = 0
  const pages = rows.map((page) =>
    page.flatMap(([top, bottom, ...boundaries]) =>
      boundaries
        .slice(0, -1)
        .map((left, i) => {
          bar++
          const start = timeline.find((event) => event.bar === bar)!.start
          // The printed count resumes after alternate endings and pickups.
          const ordinal = map.pickup ? bar - 1 : bar
          const alternate = id === 'fur-elise' ? 9 : id === 'waltz-in-b-minor' ? 65 : -1
          const number = alternate >= 0 && ordinal >= alternate ? ordinal - 1 : ordinal
          return {
            bar,
            number:
              ordinal === alternate
                ? number + (id === 'fur-elise' ? ' (second ending)' : ' (pickup)')
                : number,
            start,
            top,
            bottom,
            left,
            right: boundaries[i + 1],
          }
        })
        .filter((m) => !preview || m.start < 30),
    ),
  )
  return { pages, timeline: preview ? timeline.filter((event) => event.start < 30) : timeline }
}

export type Measure = ReturnType<typeof measureMap>['pages'][number][number]

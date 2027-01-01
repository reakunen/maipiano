import { coverGrid, coverMelody, tempoSections, type Evidence } from './cover-timing'
import {
  coverVersion,
  textureFeatures,
  textureProbabilities,
  transitionScore,
  type Cell,
  type Texture,
} from './cover-texture'
import { keySignature } from './quantize'
import { scoreSchema } from './score-schema'
import type { Performance } from './performance'
import type { PlayingLevel, Score } from './score'

type Note = Score['notes'][number]
type Chord = { root: number; kind: 'major' | 'minor' }
type Reason = 'timing' | 'harmony' | 'space' | 'reach' | 'pickup'
type Choice = {
  notes: Note[]
  texture: Texture
  value: number
  confidence: number
  fallback?: Reason
  chord?: Chord
}
const end = (n: Note) => n.start + n.duration
const byTime = (a: Note, b: Note) => a.start - b.start || a.pitch - b.pitch
const key = (n: Evidence, staff: 1 | 2): Note => ({
  start: n.start,
  pitch: n.pitch,
  duration: n.duration,
  staff,
  velocity: staff === 1 ? 0.48 + 0.42 * n.velocity : Math.min(0.56, 0.73 * n.velocity),
})

// A stable bass and both characteristic tones must be audible together.
// Don't write a pattern across a moving bass or guess between major and minor.
function harmonyFor(cell: Cell) {
  const first = cell.bass[0]
  if (!first || first.start !== cell.start || first.confidence < 0.55 || first.duration < 0.75) return
  const root = first.pitch % 12
  if (cell.bass.some((n) => n.pitch % 12 !== root)) return
  const power = new Array<number>(12).fill(0)
  for (const n of cell.harmony) {
    if (n.start >= end(first) || n.duration < 0.5) continue
    power[(n.pitch - root) % 12] += n.confidence * Math.min(1, n.duration)
  }
  const third = power[4] > power[3] ? 4 : 3
  if (power[third] < 0.32 || power[7] < 0.32 || power[third] < 1.5 * power[7 - third]) return
  if (
    Math.max(...power.filter((_, i) => ![0, third, 7].includes(i))) >
    Math.min(power[third], power[7]) * 1.4
  )
    return
  const chord: Chord = { root, kind: third === 4 ? 'major' : 'minor' }
  return { chord, third, confidence: Math.min(first.confidence, power[third], power[7]) }
}

function fits(notes: Note[], melody: Note[], level: PlayingLevel, bpm: number) {
  const span = level === 'Advanced' ? 12 : 9
  let held: Note[] = []
  for (const [i, n] of notes.entries()) {
    held = held.filter((a) => end(a) > n.start)
    if (held.some((a) => Math.abs(n.pitch - a.pitch) > span || n.pitch === a.pitch)) return false
    if (held.length >= (level === 'Beginner' ? 1 : 3)) return false
    if (melody.some((a) => a.start < end(n) && end(a) > n.start && n.pitch >= a.pitch - 2)) return false
    const prev = notes[i - 1]
    if (
      prev &&
      n.start > prev.start &&
      Math.abs(n.pitch - prev.pitch) > 9 &&
      ((n.start - prev.start) * 60) / bpm < 0.32
    )
      return false
    held.push(n)
  }
  return true
}

function choices(
  cells: Cell[],
  i: number,
  sounding: Note[],
  level: PlayingLevel,
  bpm: number,
  reliable: boolean,
) {
  const cell = cells[i]
  const { start, bass, length } = cell
  const first = bass[0]
  const options: Choice[] = []
  const texture = textureProbabilities(textureFeatures(cell, cells[i - 1], cells[i + 1]))
  const detected: Note[] = []
  for (const n of bass) {
    const prior = detected.at(-1)
    if (prior?.start === n.start) continue
    if (prior) prior.duration = Math.min(prior.duration, n.start - prior.start)
    const note = key(n, 2)
    note.duration = Math.min(note.duration, start + length - note.start)
    if (fits([note], sounding, level, bpm)) detected.push(note)
  }
  const proof = harmonyFor(cell)
  const fallback = (reason: Reason): Choice[] => [
    {
      notes: detected,
      texture: detected.length ? 'anchor' : 'space',
      value: 0,
      confidence: 0,
      fallback: reason,
    },
  ]
  if (!first) return fallback('space')
  if (length !== 2) return fallback('pickup')
  if (!reliable) return fallback('timing')
  if (!proof || first.pitch < 28 || first.pitch > 53) return fallback('harmony')
  const { third, chord, confidence } = proof
  const span = Math.min(2, first.duration)
  // Never bridge a hole in the accompaniment with a generated pattern.
  if (span < 1.25 || bass.length !== 1 || first.duration > length + 0.25) return fallback('harmony')
  const gain = Math.min(0.54, 0.28 + 0.28 * first.velocity, ...sounding.map((n) => n.velocity * 0.72))
  function propose(kind: Texture, pattern: [number, number, number][], bonus: number) {
    const notes = pattern
      .map(([offset, step, hold]) => ({
        pitch: first.pitch + step,
        start: start + offset,
        duration: Math.min(hold, span - offset),
        staff: 2 as const,
        velocity: gain * (offset === 0 ? 1 : 0.78),
      }))
      .sort(byTime)
    if (notes.some((n) => n.duration < 0.25) || !fits(notes, sounding, level, bpm)) return
    // Make room for sung attacks. A held note or instrumental break can
    // carry a moving bass, while a busy line favors a quiet response.
    const attacks = new Set(notes.map((n) => n.start)).size
    const density = attacks + cell.lead.length
    const crowding = Math.max(0, density - 4) * (level === 'Advanced' ? 0.18 : 0.34)
    const value = 0.42 * Math.log(texture[kind] + 0.04) + bonus - crowding
    options.push({ notes, texture: kind, value, confidence, chord })
  }
  const busy = cell.lead.length >= 3 || bpm > 155
  const cadence = !cells[i + 1]?.bass.length
  const answering = !cell.lead.length && sounding.length > 0
  propose('anchor', [[0, 0, span]], cadence ? 1.5 : busy ? 0.65 : -0.05)
  if (level !== 'Beginner' && span >= 1.5) {
    // A bass with a quiet upper response keeps crowded low thirds apart.
    propose(
      'chord',
      [
        [0, 0, 1],
        [1, 7, 1],
        [1, 12 + third, 1],
      ],
      busy ? -0.35 : answering ? 0.85 : 0.24,
    )
    propose(
      'broken',
      [
        [0, 0, 1],
        [1, 7, 1],
      ],
      busy ? 0.15 : 0.35,
    )
    if (!busy && first.pitch >= 38)
      propose(
        'broken',
        [
          [0, 0, 1],
          [1, third, 0.5],
          [1.5, 7, 0.5],
        ],
        0.6,
      )
    if (!busy && span >= 1.75) {
      propose(
        'broken',
        [
          [0, 0, 0.5],
          [0.5, 7, 0.5],
          [1, 12, 0.5],
          [1.5, 7, 0.5],
        ],
        cell.lead.length <= 2 ? 0.9 : 0.35,
      )
      propose(
        'pulse',
        [
          [0, 0, 1],
          [1, 12, 1],
        ],
        0,
      )
    }
  }
  return options.length ? options : fallback('reach')
}

type Path = { value: number; last?: Note; picks: Choice[] }

// Score transitions over two bars. Shared melodic contours get a soft
// preference for the earlier texture, never a copied pitch or forced chord.
function plan(
  cells: Cell[],
  melody: Note[],
  meter: number,
  level: PlayingLevel,
  bpm: number,
  reliable: (from: number, to: number) => boolean,
) {
  const memory = new Map<string, Texture[]>()
  const result: Choice[] = []
  let last: Note | undefined
  let i = 0
  while (i < cells.length) {
    const first = i
    const width = cells[i].length === 2 ? 2 * meter : cells[i].length
    while (i < cells.length && cells[i].start < cells[first].start + width) i++
    const phrase = cells.slice(first, i)
    const motif = phrase.flatMap((c) => c.lead)
    const signature = motif.map((n) => [n.start - cells[first].start, n.pitch - motif[0].pitch]).join('/')
    const recall = motif.length >= 4 ? memory.get(signature) : undefined
    let paths: Path[] = [{ value: 0, last, picks: [] }]
    for (const [j, cell] of phrase.entries()) {
      const stop = cell.start + cell.length
      const sounding = melody.filter((n) => end(n) > cell.start && n.start < stop)
      const variants = choices(cells, first + j, sounding, level, bpm, reliable(cell.start, stop))
      const next: Path[] = []
      for (const path of paths) {
        for (const pick of variants) {
          const attack = pick.notes[0]
          const prior = path.picks.at(-1)
          const transition =
            prior && !pick.fallback && !prior.fallback ? transitionScore(prior.texture, pick.texture) : 0
          const repeat = recall?.[j] === pick.texture ? 0.4 : 0
          let movement = 0
          if (attack && path.last) {
            const distance = Math.abs(attack.pitch - path.last.pitch)
            const seconds = ((attack.start - path.last.start) * 60) / bpm
            movement = (Math.max(0, distance - 7) * 0.08) / Math.max(0.2, seconds)
          }
          next.push({
            last: pick.notes.at(-1),
            value: path.value + pick.value + 0.18 * transition + repeat - movement,
            picks: [...path.picks, pick],
          })
        }
      }
      paths = next.sort((a, b) => b.value - a.value).slice(0, 8)
    }
    const best = paths[0]
    result.push(...best.picks)
    last = best.last
    if (motif.length >= 4 && !recall)
      memory.set(
        signature,
        best.picks.map((p) => p.texture),
      )
  }
  return result
}

export function pianoCover(source: Score, p: Performance) {
  const grid = coverGrid(p)
  if (!grid) return
  const result = scoreCoverGrid(source, grid, p.downbeats ? 'beat-this' : 'librosa')
  if (result) return { score: result.score, diagnostics: result.diagnostics }
}

// Offline comparisons can hold tempo and meter fixed while varying which
// detected attacks support the left hand. Origin maps the score to the audio.
export function scoreCoverGrid(
  source: Score,
  input: NonNullable<ReturnType<typeof coverGrid>>,
  beatSource: 'beat-this' | 'librosa',
) {
  const grid = { ...input, bass: [...input.bass] }
  const { registered, singers } = coverMelody(grid)
  if (!registered.length || !grid.bass.length) return
  // In an instrumental gap, keep an independently detected answer rather
  // than abandoning every other phrase or repeating the last melody.
  const retained = [...registered, ...grid.bass].sort(byTime)
  let cursor = 0
  const answers = new Map<number, Evidence>()
  for (const n of grid.notes) {
    if (n.source !== 'harmony' || n.confidence < 0.68 || n.duration < 0.5) continue
    while (cursor < retained.length && end(retained[cursor]) < n.start - 1) cursor++
    if (retained[cursor] && retained[cursor].start <= n.start + 1) continue
    if (!answers.has(n.start)) answers.set(n.start, n)
  }
  if (answers.size) {
    for (const n of answers.values()) {
      if (n.pitch < 55) grid.bass.push(n)
      else registered.push({ ...n })
    }
    grid.bass.sort(byTime)
    registered.sort(byTime)
    for (const [i, n] of registered.entries()) {
      const next = registered[i + 1]
      if (next) n.duration = Math.min(n.duration, next.start - n.start)
    }
  }
  const { meter, phase } = grid
  const melody = registered.map((n) => key(n, 1))
  const start = Math.min(melody[0].start, grid.bass[0].start)
  const offset = (((start - phase) % meter) + meter) % meter
  const pickup = grid.certain && offset > 0 && meter - offset <= 2
  const origin = pickup ? start - offset : start
  const limit = Math.max(...melody.map(end), ...grid.bass.map(end))
  const harmony = grid.notes.filter((n) => n.source === 'harmony' && n.confidence >= 0.45)
  const cells: Cell[] = []
  for (let t = start; t < limit;) {
    const length = pickup && t === start ? meter - offset : meter === 3 && (t - origin) % 3 === 2 ? 1 : 2
    const inside = (n: Evidence) => n.start >= t && n.start < t + length
    cells.push({
      start: t,
      length,
      lead: registered.filter(inside),
      harmony: harmony.filter(inside),
      bass: grid.bass.filter(inside),
    })
    t += length
  }
  const level = source.adaptive ? 'Intermediate' : (source.level ?? 'Intermediate')
  const tempo = tempoSections(grid, origin, limit)
  const fastest = Math.max(tempo.bpm, ...(tempo.tempos ?? []).map((t) => t.bpm))
  const picks = plan(cells, melody, meter, level, fastest, grid.reliable)
  const chords: NonNullable<Score['chords']> = []
  const notes = [...melody]
  // If a detected root spans more than one cell, let its unembellished
  // version ring until the next attack or hand conflict.
  for (const [i, pick] of picks.entries()) {
    const tail = pick.notes.at(-1)
    if (tail && (pick.fallback || pick.texture === 'anchor')) {
      const held = cells[i].bass.find((n) => n.pitch === tail.pitch && n.start === tail.start)
      if (held && end(held) > end(tail)) {
        const next = grid.bass.find((n) => n.start > tail.start)
        const conflict = melody.find((n) => n.start >= end(tail) && n.pitch <= tail.pitch + 2)
        tail.duration = Math.min(end(held), next?.start ?? Infinity, conflict?.start ?? Infinity) - tail.start
      }
    }
    notes.push(...pick.notes)
    const bar = (cells[i].start - origin) / meter
    const next = picks[i + 1]?.chord
    if (
      meter === 4 &&
      Number.isInteger(bar) &&
      pick.chord &&
      next?.root === pick.chord.root &&
      next.kind === pick.chord.kind
    )
      chords.push({ bar, ...pick.chord })
  }
  if (notes.length === melody.length) return
  const generated = picks.some((p) => !p.fallback && p.texture !== 'anchor')
  const arranged = notes.sort(byTime).map((n) => ({ ...n, start: n.start - origin }))
  const score = scoreSchema.safeParse({
    ...source,
    notes: arranged,
    ...tempo,
    beats: meter,
    denominator: 4,
    fifths: keySignature(arranged),
    pickup,
    chords: chords.length ? chords : undefined,
    arrangement: generated ? 'cover' : 'faithful',
  })
  if (!score.success) return
  return {
    origin,
    score: score.data,
    diagnostics: {
      model: coverVersion,
      pass: 'phrase',
      mode: score.data.arrangement,
      melody: singers ? 'vocal' : 'upper',
      beatSource,
      phrases: picks.map((choice, i) => ({
        start: cells[i].start - origin,
        texture: choice.texture,
        confidence: choice.confidence,
        fallback: choice.fallback,
      })),
    },
  }
}

import type { Score } from './score'

export function escapeXML(text: string) {
  return text
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

const divisions = 8 // ticks per quarter
const values = [
  [32, 'whole'],
  [24, 'half', true],
  [16, 'half'],
  [12, 'quarter', true],
  [8, 'quarter'],
  [6, 'eighth', true],
  [4, 'eighth'],
  [3, '16th', true],
  [2, '16th'],
  [1, '32nd'],
] as const

type Event = { index?: number; start: number; end: number; pitch: number; staff?: 1 | 2 }
type Slice = { offset: number; length: number; type: string; notes: Event[] }

// Split at each onset, release and barline. Tie held keys through changes
// in a chord, so overlapping notes retain their own attack and duration.
function slices(events: Event[], barStart: number, barLength: number, pulse: number) {
  const barEnd = barStart + barLength
  const cuts = new Set([barStart, barEnd])
  for (const event of events) {
    if (event.start > barStart) cuts.add(event.start)
    if (event.end < barEnd) cuts.add(event.end)
  }
  const result: Slice[] = []
  let tick = barStart
  for (const end of [...cuts].sort((a, b) => a - b)) {
    while (tick < end) {
      const offset = tick - barStart
      const notes = events.filter((e) => e.start <= tick && e.end > tick)
      // Keep off-beat syncopation readable. Avoid dotted rests.
      const [length, name, dotted] = values.find(
        ([n, , dot]) =>
          n <= end - tick &&
          (!dot || notes.length) &&
          (offset % pulse === 0 || (offset % 4 === 0 ? n <= 4 : offset % 2 === 0 ? n <= 2 : n === 1)),
      )!
      result.push({ offset, notes, length, type: `<type>${name}</type>${dotted ? '<dot/>' : ''}` })
      tick += length
    }
  }
  return result
}

function beams(group: Slice[], i: number, pulse: number) {
  const current = group[i]
  const neighbor = (other: Slice | undefined, max: number) =>
    other &&
    other.length <= max &&
    other.notes.length &&
    Math.floor(other.offset / pulse) === Math.floor(current.offset / pulse)
  if (current.length >= divisions) return ''
  let xml = ''
  for (let level = 1; level <= 3; level++) {
    const max = [7, 3, 1][level - 1]
    if (current.length > max) break
    const left = neighbor(group[i - 1], max)
    const right = neighbor(group[i + 1], max)
    if (!left && !right && level === 1) break
    const position = left
      ? right
        ? 'continue'
        : 'end'
      : right
        ? 'begin'
        : neighbor(group[i + 1], 7)
          ? 'forward hook'
          : 'backward hook'
    xml += `<beam number="${level}">${position}</beam>`
  }
  return xml
}

// Spell diatonic notes according to the score's key signature, then prefer
// naturals for chromatic alterations of those degrees.
function spelling(fifths: number) {
  const letters = 'CDEFGAB'
  const order = (fifths < 0 ? 'BEADGCF' : 'FCGDAEB').slice(0, Math.abs(fifths))
  const key = Array.from(letters, (step) => (order.includes(step) ? Math.sign(fifths) : 0))
  const offsets = [0, 2, 4, 5, 7, 9, 11]
  return Array.from({ length: 12 }, (_, pc) => {
    let index = offsets.findIndex((n, i) => (n + key[i] + 12) % 12 === pc)
    if (index < 0) index = offsets.indexOf(pc)
    if (index < 0) index = offsets.indexOf(pc + (fifths < 0 ? 1 : -1))
    const alter = ((pc - offsets[index] + 18) % 12) - 6
    return { step: letters[index], alter, signature: key[index] }
  })
}

function staffXML(
  events: Event[],
  staff: number,
  barStart: number,
  barLength: number,
  pulse: number,
  pitches: ReturnType<typeof spelling>,
  pickup = false,
  groupEighths = false,
) {
  const voice = `<voice>${staff}</voice>`
  const stave = `<staff>${staff}</staff>`
  if (!events.length && !pickup) {
    return `<note><rest measure="yes"/><duration>${barLength}</duration>${voice}${stave}</note>`
  }
  const group = slices(events, barStart, barLength, pulse)
  // In a full, even run of eighths a single beam marks the half-bar.
  // Keep mixed rhythms, rests and syncopated ties grouped by the beat.
  const paired = new Set<number>()
  if (groupEighths && !pickup && pulse === 8 && barLength === 32) {
    for (const start of [0, 16]) {
      const run = group.filter((s) => s.offset >= start && s.offset < start + 16)
      if (
        run.length === 4 &&
        run.every((s) => s.length === 4 && s.notes.length && s.notes.every((n) => n.start === barStart + s.offset))
      )
        paired.add(start)
    }
  }
  const accidentals = new Map<string, number>()
  return group
    .map(({ offset, length, type, notes }, i) => {
      const beam = beams(group, i, paired.has(offset < 16 ? 0 : 16) ? 16 : pulse)
      const duration = `<duration>${length}</duration>`
      if (!notes.length) return `<note><rest/>${duration}${voice}${type}${stave}</note>`
      return notes
        .map(({ start, end, pitch, index }, j) => {
          const { step, alter, signature } = pitches[pitch % 12]
          const octave = Math.floor((pitch - alter) / 12) - 1
          const key = step + octave
          const time = barStart + offset
          const links = []
          if (start < time) links.push('stop')
          if (end > time + length) links.push('start')
          const ties = links.map((link) => `<tie type="${link}"/>`).join('')
          const notation = links.length
            ? '<notations>' + links.map((link) => `<tied type="${link}"/>`).join('') + '</notations>'
            : ''
          let accidental = ''
          if (start === time) {
            if ((accidentals.get(key) ?? signature) !== alter) {
              accidental = `<accidental>${['flat', 'natural', 'sharp'][alter + 1]}</accidental>`
            }
            accidentals.set(key, alter)
          }
          const writtenPitch = `<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>`
          // Give every tied segment a unique SVG target for the same source note.
          const id = index === undefined ? '' : ` id="mp-${index}${time === start ? '' : '-' + time}"`
          return `<note${id}>${j ? '<chord/>' : ''}${writtenPitch}${duration}${ties}${voice}${type}${accidental}${stave}${j ? '' : beam}${notation}</note>`
        })
        .join('')
    })
    .join('')
}

export function musicXML(score: Score, editable = false) {
  const events: Event[] = []
  const keys = new Map<number, Event>()
  const ordered = score.notes
    .map((note, index) => ({ note, index }))
    .sort((a, b) => a.note.start - b.note.start)
  for (const { note, index } of ordered) {
    const start = Math.max(0, Math.round(note.start * divisions))
    const duration = Math.max(1, Math.round(note.duration * divisions))
    const pitch = Math.round(note.pitch)
    const previous = keys.get(pitch)
    if (previous?.start === start) {
      previous.end = Math.max(previous.end, start + duration)
    } else {
      if (previous && previous.end > start) previous.end = start
      const event = {
        index: editable ? index : undefined,
        start,
        end: start + duration,
        pitch,
        staff: note.staff,
      }
      keys.set(pitch, event)
      events.push(event)
    }
  }
  const beats = score.beats
  const denominator = score.denominator ?? 4
  const barLength = (beats * divisions * 4) / denominator
  const pulse = denominator === 8 && beats % 3 === 0 ? 12 : divisions
  const fifths = score.fifths ?? 0
  const pitches = spelling(fifths)
  const end = events.reduce((max, event) => Math.max(max, event.end), 0)
  const count = Math.ceil(end / barLength)
  // Only a documented pickup can omit leading padding. Arbitrary silence
  // in user recordings must remain a rest on both staves.
  const padding = score.pickup && events[0]?.start < barLength ? events[0].start : 0
  const bars = Array.from({ length: count }, () => ({ treble: [] as Event[], bass: [] as Event[] }))
  // Split sustained lower voices from higher melodic passages even when
  // both hands play above middle C. Keep single lines on the treble staff.
  const highVoices = events.every((e) => e.pitch >= 55)
  const sustainedLow = events.filter((e) => e.pitch <= 64 && e.end - e.start >= divisions * 1.5)
  const split = highVoices ? (sustainedLow.length >= 2 && events.some((e) => e.pitch >= 72) ? 65 : 55) : 60
  for (const event of events.sort((a, b) => a.pitch - b.pitch)) {
    for (let i = Math.floor(event.start / barLength); i * barLength < event.end; i++) {
      const treble = event.staff ? event.staff === 1 : event.pitch >= split
      bars[i][treble ? 'treble' : 'bass'].push(event)
    }
  }

  const changes = new Map(score.tempos?.map(t => [t.start, t.bpm]))
  const attributes = `<attributes>
    <divisions>${divisions}</divisions>
    <key><fifths>${fifths}</fifths></key>
    <time><beats>${beats}</beats><beat-type>${denominator}</beat-type></time>
    <staves>2</staves>
    <clef number="1"><sign>G</sign><line>2</line></clef>
    <clef number="2"><sign>F</sign><line>4</line></clef>
  </attributes>`
  function tempoMark(bpm?: number) {
    if (!bpm) return ''
    const tempo = Number(bpm.toFixed(2))
    return `<direction placement="above">
    <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempo}</per-minute></metronome></direction-type>
    <staff>1</staff><sound tempo="${tempo}"/>
  </direction>`
  }
  const symbols = new Map(score.chords?.map((chord) => [chord.bar, chord]))
  function harmony(bar: number) {
    const symbol = symbols.get(bar)
    if (!symbol) return ''
    const { step, alter } = pitches[symbol.root]
    const accidental = alter ? `<root-alter>${alter}</root-alter>` : ''
    const kind = symbol.kind === 'minor' ? '<kind text="m">minor</kind>' : '<kind text="">major</kind>'
    return `<harmony placement="above"><root><root-step>${step}</root-step>${accidental}</root>${kind}<staff>1</staff></harmony>`
  }
  const measures = bars
    .map(({ treble, bass }, i) => {
      const skip = i === 0 ? padding : 0
      const start = i * barLength + skip
      const length = barLength - skip
      return `<measure number="${padding ? i : i + 1}"${skip ? ' implicit="yes"' : ''}>
  ${i === 0 ? attributes : ''}
  ${tempoMark(i === 0 ? score.bpm : changes.get(i*barLength/divisions))}
  ${harmony(i)}${staffXML(treble, 1, start, length, pulse, pitches, !!skip, score.recordingType === 'mix')}
  <backup><duration>${length}</duration></backup>
  ${staffXML(bass, 2, start, length, pulse, pitches, !!skip, score.recordingType === 'mix')}
  ${i === count - 1 ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : ''}
</measure>`
    })
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work><work-title>${escapeXML(score.title)}</work-title></work>
  ${score.level ? `<movement-title>${escapeXML(score.title)} (${score.level})</movement-title>` : ''}
  ${score.composer ? `<identification><creator type="composer">${escapeXML(score.composer)}</creator></identification>` : ''}
  <part-list>
    <score-part id="P1">
      <part-name>Piano</part-name>
      <score-instrument id="P1-I1"><instrument-name>Piano</instrument-name></score-instrument>
      <midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>1</midi-program></midi-instrument>
    </score-part>
  </part-list>
  <part id="P1">
${measures}
  </part>
</score-partwise>`
}

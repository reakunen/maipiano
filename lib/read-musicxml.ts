import { scoreSeconds } from './tempo'
import { noteOrder, type Note } from './score-editor'
import type { Score } from './score'

// Parse only musical values from a single piano part. Imported markup never
// enters the page or the renderer. Re-engrave from validated events instead.
export function readMusicXML(text: string, filename: string): Score {
  if (/<!ENTITY|<!DOCTYPE[^>]*\[/i.test(text)) throw new Error('Unsupported XML declarations.')
  const xml = new DOMParser().parseFromString(text, 'application/xml')
  const root = xml.documentElement
  if (root.localName !== 'score-partwise' || xml.querySelector('parsererror'))
    throw new Error('Choose an uncompressed MusicXML partwise score.')
  const parts = root.querySelectorAll(':scope > part')
  if (parts.length !== 1) throw new Error('Choose a score with one piano part.')
  const part = parts[0]
  if (part.querySelector('transpose, grace, unpitched, time-modification, repeat, ending, octave-shift, cue'))
    throw new Error('This score uses notation the editor cannot preserve. Choose a simpler piano score.')
  const content = (parent: Element, selector: string) => parent.querySelector(selector)?.textContent?.trim()
  const first = part.querySelector('measure')
  if (!first) throw new Error('No measures found.')
  const beats = Number(content(first, 'time beats') ?? 4)
  const denominator = Number(content(first, 'time beat-type') ?? 4)
  const fifths = Number(content(first, 'key fifths') ?? 0)
  const bpm = Number(
    first.querySelector('sound[tempo]')?.getAttribute('tempo') ?? content(first, 'per-minute') ?? 120,
  )
  if (
    !Number.isInteger(beats) ||
    beats < 2 ||
    beats > 12 ||
    (denominator !== 4 && denominator !== 8) ||
    !Number.isInteger(fifths) ||
    Math.abs(fifths) > 7 ||
    !(bpm >= 25 && bpm <= 350)
  )
    throw new Error('Unsupported meter, tempo or key signature.')
  if (
    [...part.querySelectorAll('time')].some(
      (el) => Number(content(el, 'beats')) !== beats || Number(content(el, 'beat-type')) !== denominator,
    ) ||
    [...part.querySelectorAll('key')].some((el) => Number(content(el, 'fifths')) !== fifths)
  )
    throw new Error('Choose a score with a single key and time signature.')
  const tempos: NonNullable<Score['tempos']> = []
  let divisions = 0,
    barStart = 0
  const bar = (beats * 4) / denominator
  const notes: Note[] = []
  const ties = new Map<number, Note>()
  const steps: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
  const pickup = first.getAttribute('implicit') === 'yes'
  for (const measure of part.querySelectorAll(':scope > measure')) {
    let cursor = 0,
      onset = 0,
      length = 0
    const initial = notes.length
    for (const element of measure.children) {
      const marking = element.matches('sound[tempo]') ? element : element.querySelector('sound[tempo]')
      if (marking) {
        const next = Number(marking.getAttribute('tempo'))
        if (next !== (tempos.at(-1)?.bpm ?? bpm)) {
          if (cursor || length || Number(content(element, 'offset') ?? 0) ||
              next < 25 || next > 350 || !Number.isFinite(next) || !barStart ||
              tempos.length >= 120 || tempos.at(-1)?.start === barStart)
            throw new Error('Use tempo changes at measure boundaries only.')
          tempos.push({ start: barStart, bpm: next })
        }
      }
      if (element.localName === 'attributes') {
        divisions = Number(content(element, 'divisions') ?? divisions)
        continue
      }
      if (!['note', 'backup', 'forward'].includes(element.localName)) continue
      const duration = Number(content(element, 'duration')) / divisions
      if (!(divisions > 0 && duration > 0 && Number.isInteger(duration * 8)))
        throw new Error('The editor supports rhythms through 32nd notes.')
      if (element.localName === 'backup') {
        cursor -= duration
        if (cursor < 0) throw new Error('Invalid measure timing.')
        continue
      }
      if (!element.querySelector('chord')) {
        onset = cursor
        cursor += duration
      }
      length = Math.max(length, onset + duration)
      if (element.localName === 'forward' || element.querySelector('rest')) continue
      const step = content(element, 'pitch step') ?? ''
      const pitch =
        steps[step] +
        12 * (Number(content(element, 'pitch octave')) + 1) +
        Number(content(element, 'pitch alter') ?? 0)
      const staff = Number(content(element, 'staff') ?? (pitch < 60 ? 2 : 1))
      if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127 || (staff !== 1 && staff !== 2))
        throw new Error('Unsupported pitch or staff.')
      const start = barStart + onset
      const stop = element.querySelector('tie[type="stop"],tied[type="stop"]')
      const held = ties.get(pitch)
      if (stop && (!held || held.start + held.duration !== start))
        throw new Error('An incomplete tie was found.')
      const note: Note = stop && held ? held : { start, pitch, duration, velocity: 0.7, staff }
      if (stop) note.duration += duration
      else notes.push(note)
      if (element.querySelector('tie[type="start"],tied[type="start"]')) ties.set(pitch, note)
      else ties.delete(pitch)
    }
    if (length > bar) throw new Error('A measure exceeds the time signature.')
    if (pickup && measure === first) for (const note of notes.slice(initial)) note.start += bar - length
    barStart += bar
    if (notes.length > 24000 || scoreSeconds({ bpm, tempos }, barStart - bar) > 310)
      throw new Error('Choose a shorter score.')
  }
  if (ties.size || !notes.length || notes.some((n) => scoreSeconds({ bpm, tempos }, n.start + n.duration) > 310))
    throw new Error('Choose a complete piano score up to five minutes long.')
  return {
    title: (
      content(root, 'work-title') ||
      content(root, 'movement-title') ||
      filename.replace(/\.[^.]+$/, '') ||
      'Untitled'
    ).slice(0, 100),
    composer: (content(root, 'creator[type="composer"]') || '').slice(0, 100),
    notes: notes.sort(noteOrder),
    bpm,
    ...(tempos.length ? { tempos } : {}),
    beats,
    denominator,
    fifths,
    pickup,
  }
}

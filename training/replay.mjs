// Bundled by prepare.py. Resolve the model beside this file separately for
// each run so the same arranger evaluates the baseline and the candidate.
import { readFileSync } from 'node:fs'
import { inferSections } from '../lib/specialist.ts'
import { readPerformance } from '../lib/performance.ts'
import { stabilizeSinging } from '../lib/cover-vocals.ts'
import { pianoCover } from '../lib/piano-cover.ts'
import { arrangeScore } from '../lib/arrangement.ts'
import { resolveLevel } from '../lib/adaptive-level.ts'
import { scoreSeconds } from '../lib/tempo.ts'
import { scoreMetrics, invalidMeasures, handConflicts } from '../scripts/score-metrics.mjs'
import { musicXML } from '../lib/musicxml.ts'

async function replay({ name, frames, sections, notes }) {
  const raw = await inferSections(frames, 44100, async (offset, length) => {
    const section = sections.find((s) => s.offset === offset && s.length === length)
    return readPerformance(section?.p, length / 44100)
  })
  const seed = {
    title: 'Benchmark',
    composer: '',
    adaptive: true,
    recordingType: 'mix',
    notes: [],
    bpm: 100,
    beats: 4,
  }
  const result = pianoCover(seed, stabilizeSinging(raw))
  if (!result) throw Error('Missing cover for control ' + name)
  const score = arrangeScore(resolveLevel(result.score))
  const offset = Math.min(...notes.map((n) => n.start)) - scoreSeconds(score, score.notes[0].start)
  const metrics = scoreMetrics(notes, score, offset)
  return {
    name,
    pass: result.diagnostics.pass,
    mode: score.arrangement,
    level: score.level,
    bpm: score.bpm,
    tempos: score.tempos ?? [],
    pickup: score.pickup,
    meter: score.beats,
    invalidMeasures: invalidMeasures(musicXML(score)),
    conflicts: handConflicts(score.notes),
    melody: metrics.melody,
    bass: metrics.bass,
    octaveErrors: metrics.octaveErrors,
    melodyRestFilled: metrics.melodyRests.filled,
    bassRestFilled: metrics.bassRests.filled,
  }
}

Promise.all(JSON.parse(readFileSync('controls.json', 'utf8')).map(replay))
  .then((result) => process.stdout.write(JSON.stringify(result)))
  .catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })

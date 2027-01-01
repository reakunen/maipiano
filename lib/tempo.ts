import type { Score } from './score'

// All offsets use the padded score clock, including a notated pickup.
export function scoreSeconds(score: Pick<Score, 'bpm' | 'tempos'>, beat: number) {
  let seconds = 0,
    previous = 0,
    bpm = score.bpm
  for (const change of score.tempos ?? []) {
    if (change.start >= beat) break
    seconds += ((change.start - previous) * 60) / bpm
    previous = change.start
    bpm = change.bpm
  }
  return seconds + ((beat - previous) * 60) / bpm
}

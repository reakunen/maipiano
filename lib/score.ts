// Legacy score values. New recordings use the original articulation.
export const pianoStyles = [
  'Original',
  'Classical piano',
  'Bossa nova',
  'Pop ballad',
  'Jazz piano',
  'Blues',
  'Ragtime',
  'Cinematic',
  'Minimalist',
] as const
export const scoreLayouts = ['Standard', 'Spacious', 'Compact'] as const
export type PianoStyle = (typeof pianoStyles)[number]
// Keep the style instructions in docs/skills/piano-sheet-music/SKILL.md in sync.
export const pianoStyleGuide: Record<PianoStyle, string> = {
  Original: 'Keep the timing and dynamics of the detected notes.',
  'Classical piano': 'Bring out the upper melody and soften the accompaniment.',
  'Bossa nova': 'Shorten chords and accent existing offbeats. Works best with a syncopated recording.',
  'Pop ballad': 'Let the melody ring over softer chords and a gently pulsing bass.',
  'Jazz piano': 'Give offbeat chords a crisp release and keep the bass light.',
  Blues: 'Lean into the backbeat and let the bass notes ring.',
  Ragtime: 'Keep the left hand short and springy. Highlight syncopation in the right hand.',
  Cinematic: 'Emphasize low downbeats and long melody notes over quiet inner voices.',
  Minimalist: 'Even out the dynamics and give each note a short, clear release.',
}
export type ScoreLayout = (typeof scoreLayouts)[number]
export const recordingTypes = ['solo', 'mix', 'unsure'] as const
export type RecordingType = (typeof recordingTypes)[number]
export const recordingLabels: Record<RecordingType, string> = {
  solo: 'One instrument',
  mix: 'Multiple instruments',
  unsure: 'I’m not sure',
}
export const playingLevels = ['Beginner', 'Intermediate', 'Advanced'] as const
export type PlayingLevel = (typeof playingLevels)[number]

/** Times and bpm are in quarter-note beats. Beats counts denominator units per measure. Velocity is normalized to [0,1]. */
export type Score = {
  title: string
  composer: string
  recordingType?: RecordingType
  /** Outcome of a Piano Cover request. Faithful indicates a fallback to detected material. */
  arrangement?: 'cover' | 'faithful'
  /** Level reduction applies only to playback and export. */
  level?: PlayingLevel
  adaptive?: true
  style?: PianoStyle
  layout?: ScoreLayout
  /** Leading padding in the first bar represents a documented anacrusis. */
  pickup?: boolean
  bpm: number
  /** Subsequent tempos at complete measure boundaries, in quarter-note beats. */
  tempos?: { start: number; bpm: number }[]
  beats: number
  denominator?: 4 | 8
  fifths?: number
  /** Inferred chord symbols use zero-based measures and MIDI pitch classes. */
  chords?: { bar: number; root: number; kind: 'major' | 'minor' }[]
  notes: { pitch: number; start: number; duration: number; velocity: number; staff?: 1 | 2 }[]
}

// Share wide unstaffed chords between hands, even on one side of middle C.
export function handSplit(low: number, high: number) {
  return high - low > 12 ? (high + low) / 2 : 60
}

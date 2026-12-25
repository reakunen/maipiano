export const pianoStyles = ['Original', 'Classical piano', 'Bossa nova'] as const
export const scoreLayouts = ['Standard', 'Spacious', 'Compact'] as const
export type PianoStyle = (typeof pianoStyles)[number]
export type ScoreLayout = (typeof scoreLayouts)[number]
export const playingLevels = ['Beginner', 'Intermediate', 'Advanced'] as const
export type PlayingLevel = (typeof playingLevels)[number]

/** Times and bpm are in quarter-note beats. Beats counts denominator units per measure. Velocity is normalized to [0,1]. */
export type Score = {
  title: string
  composer: string
  /** Keep the source notes intact. Reduce them only for playback and export. */
  level?: PlayingLevel
  style?: PianoStyle
  layout?: ScoreLayout
  /** Leading padding in the first bar represents a documented anacrusis. */
  pickup?: boolean
  bpm: number
  beats: number
  denominator?: 4 | 8
  fifths?: number
  notes: { pitch: number; start: number; duration: number; velocity: number; staff?: 1 | 2 }[]
}

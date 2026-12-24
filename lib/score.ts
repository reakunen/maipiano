/** Times and bpm are in quarter-note beats. Beats counts denominator units per measure. Velocity is normalized to [0,1]. */
export type Score = {
  title: string
  composer: string
  bpm: number
  beats: number
  denominator?: 4 | 8
  fifths?: number
  notes: { pitch: number; start: number; duration: number; velocity: number; staff?: 1 | 2 }[]
}
